import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db';
import {
	accounts,
	securityTransactions,
	transactionCategories,
	transactions,
	transferRejections,
	transfers
} from '../db/schema';
import { internalTransferCategoryId } from './categories';

/** Max days between the outgoing and incoming side of a transfer. */
export const TRANSFER_WINDOW_DAYS = 3;

export interface TransferCandidate {
	id: number;
	accountId: number;
	bookingDate: string;
	amountCents: number;
	counterpartyIban: string | null;
}

export interface OwnAccount {
	id: number;
	iban: string | null;
	name: string;
	/** Money between a personal and a business account is real income/spending, not a transfer. */
	scope?: 'personal' | 'business';
}

/** A fund buy (positive) or sell (negative) on an investment account, from the portfolio import. */
export interface FundTrade {
	date: string;
	/** Cash that left the current account for a buy (positive), or came back for a sell (negative). */
	amountCents: number;
	accountId: number;
	accountName: string;
}

/** Max days between a fund trade and the matching cash movement. */
export const FUND_TRADE_WINDOW_DAYS = 5;

export interface DetectedTransfer {
	outId: number | null;
	inId: number | null;
	outAccountId: number;
	inAccountId: number;
	status: 'confirmed' | 'suggested';
	reason: string;
}

const dayDiff = (a: string, b: string) =>
	Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000;

/**
 * Pure matching logic.
 *
 * 1. Pairs: an outgoing and an incoming transaction of the same amount, on two different
 *    own accounts, at most 3 days apart. Confirmed when an IBAN on either side points to the
 *    other account; otherwise only suggested (same amount on the same days can be chance).
 *    If several incoming rows fit equally well, the pair is only suggested.
 * 2. One side only: the counterparty IBAN is one of your own accounts, but the other side
 *    isn't imported (yet). Confirmed.
 * 3. Fund trades: cash leaving (or entering) a personal account for a fund buy (sell) from
 *    the portfolio import, same amount within 5 days. Confirmed.
 * Only accounts in the same scope match: money between a personal and a business account is
 * real income or spending.
 */
export function matchTransfers(
	txs: TransferCandidate[],
	own: OwnAccount[],
	rejectedPairs: Set<string> = new Set(),
	fundTrades: FundTrade[] = []
): DetectedTransfer[] {
	const ownIds = new Set(own.map((a) => a.id));
	const scopeOf = new Map(own.map((a) => [a.id, a.scope ?? 'personal']));
	const sameScope = (a: number, b: number) => scopeOf.get(a) === scopeOf.get(b);
	const ibanOf = new Map(own.map((a) => [a.id, a.iban]));
	const accountByIban = new Map(own.filter((a) => a.iban).map((a) => [a.iban!, a]));
	const nameOf = new Map(own.map((a) => [a.id, a.name]));

	const candidates = txs.filter((t) => ownIds.has(t.accountId) && t.amountCents !== 0);
	const outs = candidates
		.filter((t) => t.amountCents < 0)
		.sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id - b.id);
	const insByAmount = new Map<number, TransferCandidate[]>();
	for (const t of candidates.filter((t) => t.amountCents > 0)) {
		insByAmount.set(t.amountCents, [...(insByAmount.get(t.amountCents) ?? []), t]);
	}

	/**
	 * A counterparty IBAN on one side must not contradict the other side's account:
	 * if that account's IBAN is known it must be equal; if unknown, the IBAN must at least
	 * not belong to a different own account.
	 */
	const ibanCompatible = (sideIban: string | null, otherAccountId: number) => {
		if (!sideIban) return true;
		const otherIban = ibanOf.get(otherAccountId);
		if (otherIban) return sideIban === otherIban;
		return !accountByIban.has(sideIban);
	};

	const used = new Set<number>();
	const result: DetectedTransfer[] = [];

	for (const out of outs) {
		const options = (insByAmount.get(-out.amountCents) ?? [])
			.filter(
				(i) =>
					!used.has(i.id) &&
					i.accountId !== out.accountId &&
					sameScope(i.accountId, out.accountId) &&
					dayDiff(i.bookingDate, out.bookingDate) <= TRANSFER_WINDOW_DAYS &&
					!rejectedPairs.has(`${out.id}:${i.id}`) &&
					ibanCompatible(out.counterpartyIban, i.accountId) &&
					ibanCompatible(i.counterpartyIban, out.accountId)
			)
			.map((i) => {
				const outPointsToIn =
					!!out.counterpartyIban && out.counterpartyIban === ibanOf.get(i.accountId);
				const inPointsToOut =
					!!i.counterpartyIban && i.counterpartyIban === ibanOf.get(out.accountId);
				const ibanEvidence = outPointsToIn || inPointsToOut;
				const score = (ibanEvidence ? 10 : 0) - dayDiff(i.bookingDate, out.bookingDate);
				return { i, ibanEvidence, score };
			})
			.sort((a, b) => b.score - a.score);
		if (!options.length) continue;

		const best = options[0];
		const tie = options.length > 1 && options[1].score === best.score;
		used.add(out.id);
		used.add(best.i.id);
		const route = `${nameOf.get(out.accountId)} → ${nameOf.get(best.i.accountId)}`;
		result.push({
			outId: out.id,
			inId: best.i.id,
			outAccountId: out.accountId,
			inAccountId: best.i.accountId,
			status: best.ibanEvidence && !tie ? 'confirmed' : 'suggested',
			reason: best.ibanEvidence
				? `${route}: same amount, IBAN matches${tie ? ' (several possible matches)' : ''}`
				: `${route}: same amount within ${TRANSFER_WINDOW_DAYS} days${tie ? ' (several possible matches)' : ''}`
		});
	}

	for (const t of candidates) {
		if (used.has(t.id) || !t.counterpartyIban) continue;
		const other = accountByIban.get(t.counterpartyIban);
		if (!other || other.id === t.accountId || !sameScope(other.id, t.accountId)) continue;
		if (rejectedPairs.has(`${t.id}:`)) continue;
		used.add(t.id);
		result.push({
			outId: t.amountCents < 0 ? t.id : null,
			inId: t.amountCents > 0 ? t.id : null,
			outAccountId: t.amountCents < 0 ? t.accountId : other.id,
			inAccountId: t.amountCents < 0 ? other.id : t.accountId,
			status: 'confirmed',
			reason:
				t.amountCents < 0
					? `${nameOf.get(t.accountId)} → ${other.name}: counterparty is your own account`
					: `${other.name} → ${nameOf.get(t.accountId)}: counterparty is your own account`
		});
	}
	// 3. Cash for fund buys/sells: a movement of the same amount within 5 days of a trade
	//    on an investment account is a transfer into (or out of) that investment account.
	const trades = [...fundTrades].sort((a, b) => a.date.localeCompare(b.date));
	for (const trade of trades) {
		const match = candidates
			.filter(
				(t) =>
					!used.has(t.id) &&
					scopeOf.get(t.accountId) === 'personal' &&
					t.amountCents === -trade.amountCents &&
					dayDiff(t.bookingDate, trade.date) <= FUND_TRADE_WINDOW_DAYS &&
					!rejectedPairs.has(`${t.id}:`)
			)
			.sort((a, b) => dayDiff(a.bookingDate, trade.date) - dayDiff(b.bookingDate, trade.date))[0];
		if (!match) continue;
		used.add(match.id);
		result.push({
			outId: match.amountCents < 0 ? match.id : null,
			inId: match.amountCents > 0 ? match.id : null,
			outAccountId: match.amountCents < 0 ? match.accountId : trade.accountId,
			inAccountId: match.amountCents < 0 ? trade.accountId : match.accountId,
			status: 'confirmed',
			reason:
				match.amountCents < 0
					? `${nameOf.get(match.accountId)} → ${trade.accountName}: fund purchase`
					: `${trade.accountName} → ${nameOf.get(match.accountId)}: fund sale`
		});
	}
	return result;
}

/**
 * Recomputes all automatic transfers. Transfers you confirmed, pairs you rejected and
 * transactions you categorised by hand are left alone. Confirmed transfers get the built-in
 * "Between own accounts" category so they drop out of income and spending.
 */
export async function detectTransfers(db: Db): Promise<{ confirmed: number; suggested: number }> {
	const categoryId = await internalTransferCategoryId(db);

	return db.transaction(async (tx) => {
		// 1. Throw away the previous automatic result.
		await tx.delete(transactionCategories).where(eq(transactionCategories.source, 'transfer'));
		await tx.delete(transfers).where(eq(transfers.manual, false));

		// 2. Inputs.
		const own = (
			await tx
				.select({ id: accounts.id, iban: accounts.iban, name: accounts.name, role: accounts.role })
				.from(accounts)
				.where(eq(accounts.isOwn, true))
		).map((a) => ({
			...a,
			scope: a.role === 'business' ? ('business' as const) : ('personal' as const)
		}));
		const trades = await tx
			.select({
				date: securityTransactions.date,
				type: securityTransactions.type,
				amountCents: securityTransactions.amountCents,
				accountId: securityTransactions.accountId,
				accountName: accounts.name
			})
			.from(securityTransactions)
			.innerJoin(accounts, eq(accounts.id, securityTransactions.accountId))
			// Trades you linked to a bank transaction yourself are already coupled.
			.where(isNull(securityTransactions.transactionId));
		const fundTrades: FundTrade[] = trades
			.filter((t) => /^(buy|sell)/i.test(t.type))
			.map((t) => ({
				date: t.date,
				amountCents: /^sell/i.test(t.type) ? -Math.abs(t.amountCents) : Math.abs(t.amountCents),
				accountId: t.accountId,
				accountName: t.accountName
			}));
		const manualTransfers = await tx.select().from(transfers);
		const locked = new Set(
			manualTransfers
				.flatMap((t) => [t.outTransactionId, t.inTransactionId])
				.filter((x): x is number => !!x)
		);
		const manuallyCategorised = await tx
			.selectDistinct({ id: transactionCategories.transactionId })
			.from(transactionCategories)
			.where(eq(transactionCategories.source, 'manual'));
		const manualIds = new Set(manuallyCategorised.map((m) => m.id));
		for (const id of manualIds) locked.add(id);

		const rejections = await tx.select().from(transferRejections);
		const rejectedPairs = new Set(
			rejections.flatMap((r) =>
				r.otherTransactionId
					? [
							`${r.transactionId}:${r.otherTransactionId}`,
							`${r.otherTransactionId}:${r.transactionId}`
						]
					: [`${r.transactionId}:`]
			)
		);

		const txs = (
			await tx
				.select({
					id: transactions.id,
					accountId: transactions.accountId,
					bookingDate: transactions.bookingDate,
					amountCents: transactions.amountCents,
					counterpartyIban: transactions.counterpartyIban
				})
				.from(transactions)
				.where(eq(transactions.status, 'booked'))
		).filter((t) => !locked.has(t.id));

		// 3. Match and store.
		const found = matchTransfers(txs, own, rejectedPairs, fundTrades);
		for (let i = 0; i < found.length; i += 500) {
			await tx.insert(transfers).values(
				found.slice(i, i + 500).map((f) => ({
					outTransactionId: f.outId,
					inTransactionId: f.inId,
					outAccountId: f.outAccountId,
					inAccountId: f.inAccountId,
					status: f.status,
					reason: f.reason
				}))
			);
		}

		// 4. Confirmed (automatic and manual) transfers get the transfer category.
		const confirmedIds = [
			...found.filter((f) => f.status === 'confirmed'),
			...manualTransfers.map((t) => ({ outId: t.outTransactionId, inId: t.inTransactionId }))
		]
			.flatMap((f) => [f.outId, f.inId])
			.filter((x): x is number => !!x)
			.filter((id) => !manualIds.has(id));
		await assignTransferCategory(tx as unknown as Db, confirmedIds, categoryId);

		return {
			confirmed: found.filter((f) => f.status === 'confirmed').length,
			suggested: found.filter((f) => f.status === 'suggested').length
		};
	});
}

async function assignTransferCategory(db: Db, ids: number[], categoryId: number) {
	for (let i = 0; i < ids.length; i += 1000) {
		const part = ids.slice(i, i + 1000);
		// A transfer replaces a category a rule may have set.
		await db
			.delete(transactionCategories)
			.where(
				and(
					inArray(transactionCategories.transactionId, part),
					inArray(transactionCategories.source, ['rule', 'transfer'])
				)
			);
		const amounts = await db
			.select({ id: transactions.id, amountCents: transactions.amountCents })
			.from(transactions)
			.where(inArray(transactions.id, part));
		if (amounts.length) {
			await db.insert(transactionCategories).values(
				amounts.map((a) => ({
					transactionId: a.id,
					categoryId,
					amountCents: a.amountCents,
					source: 'transfer' as const,
					confidence: 1
				}))
			);
		}
	}
}

/** Marks a (suggested) transfer as confirmed by the user; it survives re-detection. */
export async function confirmTransfer(db: Db, id: number) {
	await db.update(transfers).set({ status: 'confirmed', manual: true }).where(eq(transfers.id, id));
}

/** "Not a transfer": remembers the rejection so detection never proposes it again. */
export async function rejectTransfer(db: Db, id: number) {
	await db.transaction(async (tx) => {
		const [t] = await tx.select().from(transfers).where(eq(transfers.id, id));
		if (!t) return;
		const a = t.outTransactionId ?? t.inTransactionId!;
		const b = t.outTransactionId && t.inTransactionId ? t.inTransactionId : null;
		await tx
			.insert(transferRejections)
			.values({ transactionId: a, otherTransactionId: b })
			.onConflictDoNothing();
		await tx.delete(transfers).where(eq(transfers.id, id));
	});
}

export async function listTransfers(db: Db) {
	const tOut = alias(transactions, 't_out');
	const tIn = alias(transactions, 't_in');
	const aOut = alias(accounts, 'a_out');
	const aIn = alias(accounts, 'a_in');
	return db
		.select({
			id: transfers.id,
			status: transfers.status,
			manual: transfers.manual,
			reason: transfers.reason,
			outDate: tOut.bookingDate,
			outAccount: aOut.name,
			inDate: tIn.bookingDate,
			inAccount: aIn.name,
			amountCents: sql<number>`abs(coalesce(${tOut.amountCents}, ${tIn.amountCents}))`.mapWith(
				Number
			),
			currency: sql<string>`coalesce(${tOut.currency}, ${tIn.currency})`,
			description: sql<string | null>`coalesce(${tOut.description}, ${tIn.description})`
		})
		.from(transfers)
		.leftJoin(tOut, eq(tOut.id, transfers.outTransactionId))
		.leftJoin(tIn, eq(tIn.id, transfers.inTransactionId))
		.leftJoin(aOut, eq(aOut.id, tOut.accountId))
		.leftJoin(aIn, eq(aIn.id, tIn.accountId))
		.orderBy(
			sql`${transfers.status} desc`,
			sql`coalesce(${tOut.bookingDate}, ${tIn.bookingDate}) desc`
		);
}
