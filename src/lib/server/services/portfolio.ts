import { createHash } from 'node:crypto';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	importBatches,
	positionSnapshots,
	securities,
	securityTransactions
} from '../db/schema';
import { fileHash } from '../import/dedup';
import { parseKeytradePortfolio } from '../import/keytradePortfolio';
import { resolveAccountWithoutIban } from './imports';

export const PORTFOLIO_BANK = 'keytrade-portfolio';

export interface PortfolioImportSummary {
	alreadyImported: boolean;
	snapshotDate: string;
	positions: number;
	transactionsInserted: number;
	transactionsKnown: number;
	marketValueCents: number;
	account: { id: number; name: string } | null;
}

/** Imports a Keytrade portfolio export: securities, a position snapshot, and the transactions. */
export async function importPortfolioFile(
	db: Db,
	input: { filename: string; bytes: Uint8Array; accountId?: number; newAccountName?: string }
): Promise<PortfolioImportSummary> {
	const hash = fileHash(input.bytes);
	const [existing] = await db
		.select({ id: importBatches.id })
		.from(importBatches)
		.where(eq(importBatches.fileHash, hash));
	const parsed = await parseKeytradePortfolio(input.bytes, input.filename);
	if (existing) {
		return {
			alreadyImported: true,
			snapshotDate: parsed.snapshotDate,
			positions: 0,
			transactionsInserted: 0,
			transactionsKnown: parsed.transactions.length,
			marketValueCents: 0,
			account: null
		};
	}

	return db.transaction(async (tx) => {
		const account = await resolveAccountWithoutIban(tx as unknown as Db, PORTFOLIO_BANK, input, {
			label: 'Keytrade portfolio',
			newAccountType: 'investment'
		});

		const [batch] = await tx
			.insert(importBatches)
			.values({
				bank: PORTFOLIO_BANK,
				filename: input.filename,
				fileHash: hash,
				file: Buffer.from(input.bytes),
				rowCount: parsed.positions.length + parsed.transactions.length,
				insertedCount: 0,
				duplicateCount: 0,
				skippedCount: 0
			})
			.returning({ id: importBatches.id });

		// Securities: positions carry the clean name, transactions only a truncated one.
		const securityIds = new Map<string, number>();
		const names = new Map<string, { name: string; type: string | null }>();
		for (const t of parsed.transactions) names.set(t.symbol, { name: t.name, type: null });
		for (const p of parsed.positions) names.set(p.symbol, { name: p.name, type: p.type });
		for (const [symbol, info] of names) {
			const [row] = await tx
				.insert(securities)
				.values({ symbol, name: info.name, type: info.type })
				.onConflictDoUpdate({
					target: securities.symbol,
					set: info.type ? { name: info.name, type: info.type } : { symbol }
				})
				.returning({ id: securities.id });
			securityIds.set(symbol, row.id);
		}

		// Snapshot of the holdings on the export date (replaces an earlier one of the same day).
		// Funds sold since an earlier export of the same day must disappear too.
		await tx
			.delete(positionSnapshots)
			.where(
				and(
					eq(positionSnapshots.accountId, account.id),
					eq(positionSnapshots.date, parsed.snapshotDate)
				)
			);
		for (const p of parsed.positions) {
			const values = {
				accountId: account.id,
				securityId: securityIds.get(p.symbol)!,
				date: parsed.snapshotDate,
				batchId: batch.id,
				quantity: p.quantity,
				averagePrice: p.averagePrice,
				lastPrice: p.lastPrice,
				costCents: p.costCents,
				marketValueCents: p.marketValueCents
			};
			await tx
				.insert(positionSnapshots)
				.values(values)
				.onConflictDoUpdate({
					target: [
						positionSnapshots.accountId,
						positionSnapshots.securityId,
						positionSnapshots.date
					],
					set: values
				});
		}

		// Transactions, without duplicates across overlapping exports.
		const seen = new Map<string, number>();
		let inserted = 0;
		for (const t of parsed.transactions) {
			const base = [t.symbol, t.date, t.type, t.quantity, t.amountCents].join('|');
			const n = (seen.get(base) ?? 0) + 1;
			seen.set(base, n);
			const res = await tx
				.insert(securityTransactions)
				.values({
					accountId: account.id,
					securityId: securityIds.get(t.symbol)!,
					batchId: batch.id,
					date: t.date,
					valueDate: t.valueDate,
					type: t.type,
					quantity: t.quantity,
					price: t.price,
					fxRate: t.fxRate,
					amountCents: t.amountCents,
					dedupHash: createHash('sha256').update(`${base}|#${n}`).digest('hex')
				})
				.onConflictDoNothing()
				.returning({ id: securityTransactions.id });
			inserted += res.length;
		}

		await tx
			.update(importBatches)
			.set({ insertedCount: inserted, duplicateCount: parsed.transactions.length - inserted })
			.where(eq(importBatches.id, batch.id));

		return {
			alreadyImported: false,
			snapshotDate: parsed.snapshotDate,
			positions: parsed.positions.length,
			transactionsInserted: inserted,
			transactionsKnown: parsed.transactions.length - inserted,
			marketValueCents: parsed.positions.reduce((s, p) => s + p.marketValueCents, 0),
			account
		};
	});
}

/** Latest snapshot per investment account, with each holding. */
export async function currentPositions(db: Db) {
	const latest = db
		.select({
			accountId: positionSnapshots.accountId,
			latestDate: sql<string>`max(${positionSnapshots.date})`.as('latest_date')
		})
		.from(positionSnapshots)
		.groupBy(positionSnapshots.accountId)
		.as('latest');
	return db
		.select({
			accountId: positionSnapshots.accountId,
			accountName: accounts.name,
			date: positionSnapshots.date,
			symbol: securities.symbol,
			name: securities.name,
			quantity: positionSnapshots.quantity,
			averagePrice: positionSnapshots.averagePrice,
			lastPrice: positionSnapshots.lastPrice,
			costCents: positionSnapshots.costCents,
			marketValueCents: positionSnapshots.marketValueCents
		})
		.from(positionSnapshots)
		.innerJoin(
			latest,
			and(
				eq(latest.accountId, positionSnapshots.accountId),
				eq(latest.latestDate, positionSnapshots.date)
			)
		)
		.innerJoin(securities, eq(securities.id, positionSnapshots.securityId))
		.innerJoin(accounts, eq(accounts.id, positionSnapshots.accountId))
		.orderBy(desc(positionSnapshots.marketValueCents));
}

/**
 * Value of an investment account on a date: the latest snapshot on or before it; before
 * the first snapshot, the net amount invested so far (an estimate, marked as such).
 */
export async function portfolioValueOn(
	db: Db,
	accountId: number,
	date: string
): Promise<{ cents: number; estimated: boolean } | null> {
	const [snap] = await db
		.select({ date: positionSnapshots.date })
		.from(positionSnapshots)
		.where(and(eq(positionSnapshots.accountId, accountId), lte(positionSnapshots.date, date)))
		.orderBy(desc(positionSnapshots.date))
		.limit(1);
	if (snap) {
		const [v] = await db
			.select({ cents: sql<number>`sum(${positionSnapshots.marketValueCents})`.mapWith(Number) })
			.from(positionSnapshots)
			.where(
				and(eq(positionSnapshots.accountId, accountId), eq(positionSnapshots.date, snap.date))
			);
		return { cents: v.cents, estimated: false };
	}
	const [invested] = await db
		.select({
			cents: sql<
				number | null
			>`sum(case when lower(${securityTransactions.type}) like 'sell%' then -${securityTransactions.amountCents} else ${securityTransactions.amountCents} end)`.mapWith(
				(v) => (v === null ? null : Number(v))
			)
		})
		.from(securityTransactions)
		.where(
			and(
				eq(securityTransactions.accountId, accountId),
				lte(securityTransactions.date, date),
				sql`lower(${securityTransactions.type}) in ('buy', 'sell')`
			)
		);
	return invested.cents === null ? null : { cents: invested.cents, estimated: true };
}
