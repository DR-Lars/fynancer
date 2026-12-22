import { and, between, eq, inArray, isNull, notLike, like, or } from 'drizzle-orm';
import type { Db } from '../db';
import { transactions } from '../db/schema';
import { matchTwins, TWIN_MAX_DAYS } from '../import/twins';
import type { NormalizedTransaction } from '../import/types';

/** Duplicate keys of rows that came from the bank sync start with this. */
export const SYNC_HASH_PREFIX = 'eb:';
export const isSyncHash = (h: string) => h.startsWith(SYNC_HASH_PREFIX);

export interface IngestItem {
	t: NormalizedTransaction;
	hash: string;
	rawId: number | null;
}

const CHUNK = 500;
const addDays = (d: string, n: number) => {
	const x = new Date(d + 'T00:00:00Z');
	x.setUTCDate(x.getUTCDate() + n);
	return x.toISOString().slice(0, 10);
};

/**
 * Drops rows this account already has: the same duplicate key, or the same key recorded as
 * the twin of a row from the other source.
 */
export async function withoutKnown(db: Db, accountId: number, items: IngestItem[]) {
	if (!items.length) return items;
	const known = new Set<string>();
	for (let i = 0; i < items.length; i += CHUNK) {
		const hashes = items.slice(i, i + CHUNK).map((x) => x.hash);
		const rows = await db
			.select({ d: transactions.dedupHash, t: transactions.twinHash })
			.from(transactions)
			.where(
				and(
					eq(transactions.accountId, accountId),
					or(inArray(transactions.dedupHash, hashes), inArray(transactions.twinHash, hashes))
				)
			);
		for (const r of rows) {
			known.add(r.d);
			if (r.t) known.add(r.t);
		}
	}
	return items.filter((x) => !known.has(x.hash));
}

/**
 * Inserts normalised rows of one account from one source (all bank-export keys or all sync
 * keys). Skips rows the account already has, and booked rows that are the same payment as an
 * unmatched row from the other source (see import/twins.ts); those get the skipped key as
 * twin. Returns the number of rows inserted.
 */
export async function insertTransactions(
	db: Db,
	accountId: number,
	batchId: number,
	items: IngestItem[]
): Promise<number> {
	let fresh = await withoutKnown(db, accountId, items);
	if (!fresh.length) return 0;

	const fromSync = isSyncHash(fresh[0].hash);
	const booked = fresh.filter((x) => x.t.status === 'booked');
	if (booked.length) {
		const dates = booked.map((x) => x.t.bookingDate).sort();
		const amounts = [...new Set(booked.map((x) => x.t.amountCents))];
		const candidates: {
			id: number;
			bookingDate: string;
			amountCents: number;
			counterpartyIban: string | null;
		}[] = [];
		for (let i = 0; i < amounts.length; i += CHUNK) {
			candidates.push(
				...(await db
					.select({
						id: transactions.id,
						bookingDate: transactions.bookingDate,
						amountCents: transactions.amountCents,
						counterpartyIban: transactions.counterpartyIban
					})
					.from(transactions)
					.where(
						and(
							eq(transactions.accountId, accountId),
							isNull(transactions.twinHash),
							eq(transactions.status, 'booked'),
							between(
								transactions.bookingDate,
								addDays(dates[0], -TWIN_MAX_DAYS),
								addDays(dates[dates.length - 1], TWIN_MAX_DAYS)
							),
							inArray(transactions.amountCents, amounts.slice(i, i + CHUNK)),
							fromSync
								? notLike(transactions.dedupHash, `${SYNC_HASH_PREFIX}%`)
								: like(transactions.dedupHash, `${SYNC_HASH_PREFIX}%`)
						)
					))
			);
		}
		const twins = matchTwins(
			booked.map((x) => x.t),
			candidates
		);
		const skip = new Set<IngestItem>();
		for (const [i, id] of twins) {
			await db
				.update(transactions)
				.set({ twinHash: booked[i].hash })
				.where(eq(transactions.id, id));
			skip.add(booked[i]);
		}
		fresh = fresh.filter((x) => !skip.has(x));
	}

	let inserted = 0;
	for (let i = 0; i < fresh.length; i += CHUNK) {
		const res = await db
			.insert(transactions)
			.values(
				fresh.slice(i, i + CHUNK).map(({ t, hash, rawId }) => ({
					accountId,
					batchId,
					rawId,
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
					dedupHash: hash
				}))
			)
			.onConflictDoNothing({ target: [transactions.accountId, transactions.dedupHash] })
			.returning({ id: transactions.id });
		inserted += res.length;
	}
	return inserted;
}
