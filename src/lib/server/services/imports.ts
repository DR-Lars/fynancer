import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	balances,
	importBatches,
	importProfiles,
	transactions,
	transactionsRaw
} from '../db/schema';
import { parseBankFile } from '../import';
import { computeDedupHashes, fileHash } from '../import/dedup';
import { BANK_NAMES, ImportError, type BankId, type NormalizedTransaction } from '../import/types';

export interface ImportInput {
	filename: string;
	bytes: Uint8Array;
	/** Account for rows without an account number (e.g. Keytrade). */
	accountId?: number;
	/** Or: create a new account with this name for those rows. */
	newAccountName?: string;
}

export interface ImportSummary {
	batchId: number;
	bank: BankId;
	alreadyImported: boolean;
	rowCount: number;
	inserted: number;
	duplicates: number;
	skipped: number;
	rejected: number;
	warnings: string[];
	accounts: { id: number; name: string }[];
}

const CHUNK = 500;

function chunks<T>(items: T[], size = CHUNK): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

function defaultAccountName(bank: BankId, iban: string): string {
	return `${BANK_NAMES[bank]} ····${iban.slice(-4)}`;
}

/** Imports one bank export. Safe to call repeatedly: duplicates are never inserted twice. */
export async function importBankFile(db: Db, input: ImportInput): Promise<ImportSummary> {
	const hash = fileHash(input.bytes);

	const [existing] = await db.select().from(importBatches).where(eq(importBatches.fileHash, hash));
	if (existing) {
		return {
			batchId: existing.id,
			bank: existing.bank as BankId,
			alreadyImported: true,
			rowCount: existing.rowCount,
			inserted: 0,
			duplicates: existing.rowCount - existing.skippedCount,
			skipped: existing.skippedCount,
			rejected: 0,
			warnings: [],
			accounts: []
		};
	}

	const parsed = parseBankFile(input.bytes);
	if (parsed.transactions.length === 0) {
		throw new ImportError('The file contains no transactions.');
	}

	return db.transaction(async (tx) => {
		// 1. Resolve the account for every row.
		const accountByKey = new Map<string, { id: number; name: string }>();
		const keyOf = (t: NormalizedTransaction) => t.accountIban ?? '';

		for (const key of new Set(parsed.transactions.map(keyOf))) {
			if (key) {
				const [found] = await tx.select().from(accounts).where(eq(accounts.iban, key));
				const account =
					found ??
					(
						await tx
							.insert(accounts)
							.values({ bank: parsed.bank, iban: key, name: defaultAccountName(parsed.bank, key) })
							.returning()
					)[0];
				accountByKey.set(key, { id: account.id, name: account.name });
			} else {
				accountByKey.set(
					key,
					await resolveAccountWithoutIban(tx as unknown as Db, parsed.bank, input)
				);
			}
		}

		// 2. Store the file and every raw row.
		const [batch] = await tx
			.insert(importBatches)
			.values({
				bank: parsed.bank,
				filename: input.filename,
				fileHash: hash,
				file: Buffer.from(input.bytes),
				rowCount: parsed.transactions.length + parsed.skipped.length,
				insertedCount: 0,
				duplicateCount: 0,
				skippedCount: parsed.skipped.length,
				warnings: parsed.warnings
			})
			.returning({ id: importBatches.id });

		const allRows = [
			...parsed.transactions.map((t) => ({ rowNumber: t.rowNumber, raw: t.raw })),
			...parsed.skipped.map((s) => ({ rowNumber: s.rowNumber, raw: s.raw }))
		].sort((a, b) => a.rowNumber - b.rowNumber);

		const rawIdByRow = new Map<number, number>();
		for (const part of chunks(allRows)) {
			const ids = await tx
				.insert(transactionsRaw)
				.values(part.map((r) => ({ batchId: batch.id, rowNumber: r.rowNumber, data: r.raw })))
				.returning({ id: transactionsRaw.id, rowNumber: transactionsRaw.rowNumber });
			for (const r of ids) rawIdByRow.set(r.rowNumber, r.id);
		}

		// 3. Insert normalised transactions, skipping duplicates.
		let inserted = 0;
		const byAccount = Map.groupBy(parsed.transactions, keyOf);
		for (const [key, rows] of byAccount) {
			const accountId = accountByKey.get(key)!.id;
			const hashes = computeDedupHashes(rows);
			const values = rows.map((t, i) => ({
				accountId,
				batchId: batch.id,
				rawId: rawIdByRow.get(t.rowNumber) ?? null,
				bookingDate: t.bookingDate,
				valueDate: t.valueDate,
				amountCents: t.amountCents,
				currency: t.currency,
				counterpartyName: t.counterpartyName,
				counterpartyIban: t.counterpartyIban,
				counterpartyBic: t.counterpartyBic,
				description: t.description,
				structuredReference: t.structuredReference,
				transactionType: t.transactionType,
				bankReference: t.bankReference,
				status: t.status,
				statusReason: t.statusReason,
				balanceAfterCents: t.balanceAfterCents,
				dedupHash: hashes[i]
			}));
			for (const part of chunks(values)) {
				const res = await tx
					.insert(transactions)
					.values(part)
					.onConflictDoNothing({ target: [transactions.accountId, transactions.dedupHash] })
					.returning({ id: transactions.id });
				inserted += res.length;
			}

			// 4. End-of-day balances, when the bank provides them (KBC).
			await storeBankBalances(tx as unknown as Db, accountId, rows);
		}

		const duplicates = parsed.transactions.length - inserted;
		await tx
			.update(importBatches)
			.set({ insertedCount: inserted, duplicateCount: duplicates })
			.where(eq(importBatches.id, batch.id));

		return {
			batchId: batch.id,
			bank: parsed.bank,
			alreadyImported: false,
			rowCount: allRows.length,
			inserted,
			duplicates,
			skipped: parsed.skipped.length,
			rejected: parsed.transactions.filter((t) => t.status === 'rejected').length,
			warnings: parsed.warnings,
			accounts: [...accountByKey.values()]
		};
	});
}

/**
 * Account for a file that doesn't name one: the chosen account, a new one, or the one
 * remembered for this kind of file. Remembers the choice.
 */
export async function resolveAccountWithoutIban(
	tx: Db,
	bank: string,
	input: Pick<ImportInput, 'accountId' | 'newAccountName'>,
	options: { label?: string; newAccountType?: (typeof accounts.$inferInsert)['type'] } = {}
): Promise<{ id: number; name: string }> {
	let account: { id: number; name: string } | undefined;

	if (input.accountId) {
		[account] = await tx
			.select({ id: accounts.id, name: accounts.name })
			.from(accounts)
			.where(eq(accounts.id, input.accountId));
		if (!account) throw new ImportError('The selected account does not exist.');
	} else if (input.newAccountName?.trim()) {
		[account] = await tx
			.insert(accounts)
			.values({
				bank,
				name: input.newAccountName.trim(),
				type: options.newAccountType ?? 'checking'
			})
			.returning({ id: accounts.id, name: accounts.name });
	} else {
		const [profile] = await tx
			.select({ id: accounts.id, name: accounts.name })
			.from(importProfiles)
			.innerJoin(accounts, eq(accounts.id, importProfiles.defaultAccountId))
			.where(eq(importProfiles.bank, bank));
		account = profile;
	}

	if (!account) {
		throw new ImportError(
			`This ${options.label ?? BANK_NAMES[bank as BankId] ?? bank} file doesn't say which account it belongs to. Choose an account or create a new one.`
		);
	}

	await tx
		.insert(importProfiles)
		.values({ bank, defaultAccountId: account.id })
		.onConflictDoUpdate({ target: importProfiles.bank, set: { defaultAccountId: account.id } });
	return account;
}

async function storeBankBalances(tx: Db, accountId: number, rows: NormalizedTransaction[]) {
	const withBalance = rows.filter((t) => t.balanceAfterCents !== null);
	if (!withBalance.length) return;

	// Put the rows in chronological order, then the last row of each day is the end-of-day balance.
	const ascending = withBalance[0].bookingDate <= withBalance[withBalance.length - 1].bookingDate;
	const ordered = ascending ? withBalance : [...withBalance].reverse();
	const endOfDay = new Map<string, number>();
	for (const t of ordered) endOfDay.set(t.bookingDate, t.balanceAfterCents!);

	const values = [...endOfDay].map(([date, balanceCents]) => ({
		accountId,
		date,
		balanceCents,
		source: 'bank' as const
	}));
	for (const part of chunks(values)) {
		await tx
			.insert(balances)
			.values(part)
			.onConflictDoUpdate({
				target: [balances.accountId, balances.date],
				set: { balanceCents: sql`excluded.balance_cents`, source: sql`excluded.source` }
			});
	}
}

export async function listImports(db: Db, limit = 20) {
	return db
		.select({
			id: importBatches.id,
			bank: importBatches.bank,
			filename: importBatches.filename,
			rowCount: importBatches.rowCount,
			insertedCount: importBatches.insertedCount,
			duplicateCount: importBatches.duplicateCount,
			skippedCount: importBatches.skippedCount,
			warnings: importBatches.warnings,
			createdAt: importBatches.createdAt
		})
		.from(importBatches)
		.orderBy(desc(importBatches.createdAt))
		.limit(limit);
}

/** Deletes an import and every transaction it created (raw rows cascade). */
export async function deleteImport(db: Db, batchId: number) {
	await db.delete(importBatches).where(eq(importBatches.id, batchId));
}
