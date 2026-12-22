/**
 * Automatic bank sync (phase 4) through Enable Banking.
 *
 * A connection is one PSD2 consent at one bank. Synced rows become an import batch like a
 * bank export (file = the JSON the bank returned), go through the same duplicate detection,
 * and a payment that is already there from an export is recognised as its twin
 * (services/ingest.ts), so mixing exports and sync never counts anything twice.
 */
import { randomBytes, createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, lt, max, ne, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	balances,
	bankConnectionAccounts,
	bankConnections,
	importBatches,
	transactions,
	transactionsRaw
} from '../db/schema';
import { bankIdFor, mapTransaction, pickBalance, syncDedupHashes } from '../import/enableBanking';
import type { NormalizedTransaction } from '../import/types';
import type { DetectedAlert } from './alertsDetect';
import { EnableBankingError, type Aspsp, type EnableBankingClient } from './enableBanking';
import { insertTransactions, withoutKnown, type IngestItem } from './ingest';

const DAY = 86_400_000;
/** Consent asked for when the bank doesn't say its maximum. */
export const DEFAULT_CONSENT_DAYS = 180;
/** Banks allow about 4 unattended fetches a day; once a day is plenty. */
export const SYNC_EVERY_HOURS = 20;
/** Re-fetch this many days before the last synced date: late bookings still come in. */
export const OVERLAP_DAYS = 7;
/** First sync of an account without any data: go back this far (most banks give ≥ 1 year). */
export const FIRST_SYNC_DAYS = 365;
/** Remind this many days before the consent ends. */
export const CONSENT_WARN_DAYS = 14;
export const CONSENT_CRITICAL_DAYS = 3;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => isoDate(new Date(Date.parse(d + 'T00:00:00Z') + n * DAY));

export const BANK_SYNC_HREF = '/sync';

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export async function listConnections(db: Db) {
	const conns = await db
		.select()
		.from(bankConnections)
		.where(ne(bankConnections.status, 'pending'))
		.orderBy(asc(bankConnections.aspspName), desc(bankConnections.createdAt));
	const accs = conns.length
		? await db
				.select({
					id: bankConnectionAccounts.id,
					connectionId: bankConnectionAccounts.connectionId,
					accountId: bankConnectionAccounts.accountId,
					accountName: accounts.name,
					iban: bankConnectionAccounts.iban,
					name: bankConnectionAccounts.name,
					syncedUntil: bankConnectionAccounts.syncedUntil
				})
				.from(bankConnectionAccounts)
				.innerJoin(accounts, eq(accounts.id, bankConnectionAccounts.accountId))
				.where(
					inArray(
						bankConnectionAccounts.connectionId,
						conns.map((c) => c.id)
					)
				)
				.orderBy(accounts.name)
		: [];
	const byConn = Map.groupBy(accs, (a) => a.connectionId);
	return conns.map((c) => ({
		id: c.id,
		aspspName: c.aspspName,
		aspspCountry: c.aspspCountry,
		status: c.status,
		validUntil: c.validUntil,
		lastSyncAt: c.lastSyncAt,
		lastError: c.lastError,
		createdAt: c.createdAt,
		accounts: byConn.get(c.id) ?? []
	}));
}

/** Whole days until the consent ends (negative = ended), or null when unknown. */
export const daysLeft = (validUntil: Date | null, now: Date) =>
	validUntil ? Math.floor((validUntil.getTime() - now.getTime()) / DAY) : null;

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

/** Starts the bank's consent screen. Returns the URL to send the browser to. */
export async function startConnection(
	db: Db,
	client: EnableBankingClient,
	aspsp: Pick<Aspsp, 'name' | 'country' | 'maximum_consent_validity'>,
	redirectUrl: string,
	now = new Date()
): Promise<string> {
	const seconds = aspsp.maximum_consent_validity ?? DEFAULT_CONSENT_DAYS * 86_400;
	// A few minutes short of the maximum: some banks refuse a validity that is exactly it.
	const validUntil = new Date(now.getTime() + Math.max(seconds - 600, 3600) * 1000);
	const state = randomBytes(24).toString('base64url');
	// Old attempts that never came back are useless.
	await db
		.delete(bankConnections)
		.where(
			and(
				eq(bankConnections.status, 'pending'),
				lt(bankConnections.createdAt, new Date(now.getTime() - DAY))
			)
		);
	const res = await client.startAuth({
		aspsp: { name: aspsp.name, country: aspsp.country },
		validUntil,
		state,
		redirectUrl
	});
	await db.insert(bankConnections).values({
		aspspName: aspsp.name,
		aspspCountry: aspsp.country,
		state,
		status: 'pending',
		validUntil
	});
	return res.url;
}

export class BankSyncError extends Error {}

/**
 * Called when the bank sends the browser back. Creates the session, ties every account to
 * one of ours (by IBAN, or a new account) and replaces an older connection to the same bank.
 */
export async function completeConnection(
	db: Db,
	client: EnableBankingClient,
	p: { code: string; state: string }
) {
	const [conn] = await db
		.select()
		.from(bankConnections)
		.where(and(eq(bankConnections.state, p.state), eq(bankConnections.status, 'pending')));
	if (!conn)
		throw new BankSyncError('This bank link has expired or was already used. Start again.');

	const session = await client.createSession(p.code);
	const bank = bankIdFor(conn.aspspName);

	return db.transaction(async (tx) => {
		const linked: { accountId: number; name: string; created: boolean }[] = [];
		// Older connections to the same bank: their sync progress carries over, then they go.
		const older = await tx
			.select({ id: bankConnections.id, sessionId: bankConnections.sessionId })
			.from(bankConnections)
			.where(
				and(
					eq(bankConnections.aspspName, conn.aspspName),
					eq(bankConnections.aspspCountry, conn.aspspCountry),
					ne(bankConnections.id, conn.id),
					ne(bankConnections.status, 'pending')
				)
			);
		const progress = new Map<number, string | null>();
		if (older.length) {
			for (const r of await tx
				.select({
					accountId: bankConnectionAccounts.accountId,
					syncedUntil: bankConnectionAccounts.syncedUntil
				})
				.from(bankConnectionAccounts)
				.where(
					inArray(
						bankConnectionAccounts.connectionId,
						older.map((o) => o.id)
					)
				))
				if (r.syncedUntil && (progress.get(r.accountId) ?? '') < r.syncedUntil)
					progress.set(r.accountId, r.syncedUntil);
			await tx.delete(bankConnections).where(
				inArray(
					bankConnections.id,
					older.map((o) => o.id)
				)
			);
		}

		for (const a of session.accounts ?? []) {
			const iban = a.account_id?.iban?.replace(/\s+/g, '').toUpperCase() || null;
			let account = iban
				? (await tx.select().from(accounts).where(eq(accounts.iban, iban)))[0]
				: undefined;
			let created = false;
			if (!account) {
				const label = a.name?.trim() || (iban ? `····${iban.slice(-4)}` : a.uid.slice(0, 8));
				[account] = await tx
					.insert(accounts)
					.values({
						bank,
						iban,
						name: `${conn.aspspName} ${label}`,
						currency: a.currency ?? 'EUR'
					})
					.returning();
				created = true;
			}
			await tx
				.insert(bankConnectionAccounts)
				.values({
					connectionId: conn.id,
					uid: a.uid,
					accountId: account.id,
					iban,
					name: a.name ?? null,
					syncedUntil: progress.get(account.id) ?? null
				})
				.onConflictDoUpdate({
					target: bankConnectionAccounts.uid,
					set: { connectionId: conn.id, accountId: account.id }
				});
			linked.push({ accountId: account.id, name: account.name, created });
		}

		await tx
			.update(bankConnections)
			.set({
				sessionId: session.session_id,
				status: 'active',
				validUntil: session.access?.valid_until
					? new Date(session.access.valid_until)
					: conn.validUntil,
				lastError: null
			})
			.where(eq(bankConnections.id, conn.id));

		return { connectionId: conn.id, aspspName: conn.aspspName, accounts: linked, replaced: older };
	});
}

/** The bank sent the browser back with an error (refused, cancelled…). */
export async function failConnection(db: Db, state: string) {
	await db
		.delete(bankConnections)
		.where(and(eq(bankConnections.state, state), eq(bankConnections.status, 'pending')));
}

/** Removes a connection; ends the consent at Enable Banking when possible. Data stays. */
export async function removeConnection(db: Db, client: EnableBankingClient | null, id: number) {
	const [c] = await db.select().from(bankConnections).where(eq(bankConnections.id, id));
	if (!c) return;
	if (client && c.sessionId && c.status === 'active') {
		try {
			await client.deleteSession(c.sessionId);
		} catch {
			/* already gone at the bank: fine */
		}
	}
	await db.delete(bankConnections).where(eq(bankConnections.id, id));
}

// ---------------------------------------------------------------------------
// Syncing
// ---------------------------------------------------------------------------

export interface AccountSyncResult {
	accountId: number;
	fetched: number;
	inserted: number;
	duplicates: number;
	balance: boolean;
	warnings: string[];
}

/** Stores fetched rows of one account as an import batch. Returns how many were new. */
export async function ingestSyncedRows(
	db: Db,
	p: {
		accountId: number;
		bank: string;
		label: string;
		rows: NormalizedTransaction[];
		payload: unknown;
		now: Date;
	}
) {
	const hashes = syncDedupHashes(p.rows);
	const items: IngestItem[] = p.rows.map((t, i) => ({ t, hash: hashes[i], rawId: null }));
	return db.transaction(async (tx) => {
		const fresh = await withoutKnown(tx as unknown as Db, p.accountId, items);
		if (!fresh.length) return { inserted: 0, batchId: null as number | null };
		const bytes = Buffer.from(JSON.stringify(p.payload));
		const [batch] = await tx
			.insert(importBatches)
			.values({
				bank: p.bank,
				filename: p.label,
				fileHash: createHash('sha256')
					.update(bytes)
					.update(`${p.accountId}|${p.now.toISOString()}`)
					.digest('hex'),
				file: bytes,
				rowCount: fresh.length,
				insertedCount: 0,
				duplicateCount: 0,
				skippedCount: 0,
				warnings: []
			})
			.returning({ id: importBatches.id });
		const raws = await tx
			.insert(transactionsRaw)
			.values(fresh.map((x, i) => ({ batchId: batch.id, rowNumber: i + 1, data: x.t.raw })))
			.returning({ id: transactionsRaw.id, rowNumber: transactionsRaw.rowNumber });
		const rawIds = new Map(raws.map((r) => [r.rowNumber, r.id]));
		fresh.forEach((x, i) => (x.rawId = rawIds.get(i + 1) ?? null));
		const inserted = await insertTransactions(tx as unknown as Db, p.accountId, batch.id, fresh);
		await tx
			.update(importBatches)
			.set({ insertedCount: inserted, duplicateCount: fresh.length - inserted })
			.where(eq(importBatches.id, batch.id));
		return { inserted, batchId: batch.id };
	});
}

/** Where to start fetching an account. */
async function fetchFrom(db: Db, accountId: number, syncedUntil: string | null, today: string) {
	if (syncedUntil) return addDays(syncedUntil, -OVERLAP_DAYS);
	const [r] = await db
		.select({ d: max(transactions.bookingDate) })
		.from(transactions)
		.where(eq(transactions.accountId, accountId));
	return r?.d ? addDays(r.d, -OVERLAP_DAYS) : addDays(today, -FIRST_SYNC_DAYS);
}

/** Fetches and stores everything new for one connection. Records the outcome on it. */
export async function syncConnection(
	db: Db,
	client: EnableBankingClient,
	connectionId: number,
	now = new Date()
) {
	const [conn] = await db
		.select()
		.from(bankConnections)
		.where(eq(bankConnections.id, connectionId));
	if (!conn || conn.status !== 'active') throw new BankSyncError('This connection is not active.');
	const accs = await db
		.select({
			id: bankConnectionAccounts.id,
			uid: bankConnectionAccounts.uid,
			accountId: bankConnectionAccounts.accountId,
			accountName: accounts.name,
			bank: accounts.bank,
			syncedUntil: bankConnectionAccounts.syncedUntil
		})
		.from(bankConnectionAccounts)
		.innerJoin(accounts, eq(accounts.id, bankConnectionAccounts.accountId))
		.where(eq(bankConnectionAccounts.connectionId, connectionId));

	const today = isoDate(now);
	const results: AccountSyncResult[] = [];
	try {
		for (const a of accs) {
			const warnings: string[] = [];
			const from = await fetchFrom(db, a.accountId, a.syncedUntil, today);
			const fetched = await client.transactions(a.uid, from);
			const rows: NormalizedTransaction[] = [];
			fetched.forEach((t, i) => {
				try {
					rows.push(mapTransaction(t, i + 1));
				} catch (e) {
					warnings.push((e as Error).message);
				}
			});
			const { inserted } = await ingestSyncedRows(db, {
				accountId: a.accountId,
				bank: a.bank,
				label: `Bank sync · ${a.accountName} · ${today}`,
				rows,
				payload: {
					account: a.uid,
					date_from: from,
					fetched_at: now.toISOString(),
					transactions: fetched
				},
				now
			});

			let balance = false;
			try {
				const b = pickBalance(await client.balances(a.uid), today);
				if (b) {
					await db
						.insert(balances)
						.values({ accountId: a.accountId, date: b.date, balanceCents: b.cents, source: 'bank' })
						.onConflictDoUpdate({
							target: [balances.accountId, balances.date],
							set: { balanceCents: sql`excluded.balance_cents`, source: sql`excluded.source` }
						});
					balance = true;
				}
			} catch (e) {
				if (e instanceof EnableBankingError && e.consentGone) throw e;
				warnings.push(`Balance: ${(e as Error).message}`);
			}

			const newest = rows
				.map((r) => r.bookingDate)
				.sort()
				.at(-1);
			const syncedUntil =
				[a.syncedUntil, newest]
					.filter((d): d is string => !!d)
					.sort()
					.at(-1) ?? null;
			await db
				.update(bankConnectionAccounts)
				.set({ syncedUntil })
				.where(eq(bankConnectionAccounts.id, a.id));
			results.push({
				accountId: a.accountId,
				fetched: fetched.length,
				inserted,
				duplicates: rows.length - inserted,
				balance,
				warnings
			});
		}
	} catch (e) {
		const gone = e instanceof EnableBankingError && e.consentGone;
		await db
			.update(bankConnections)
			.set({ lastError: (e as Error).message, ...(gone ? { status: 'expired' as const } : {}) })
			.where(eq(bankConnections.id, connectionId));
		throw e;
	}
	const warnings = results.flatMap((r) => r.warnings);
	await db
		.update(bankConnections)
		.set({
			lastSyncAt: now,
			lastError: warnings.length ? warnings.join('; ').slice(0, 1000) : null
		})
		.where(eq(bankConnections.id, connectionId));
	return results;
}

/**
 * The daily part of the hourly job: marks ended consents, then syncs every active
 * connection not synced in the last SYNC_EVERY_HOURS. Errors are recorded per connection.
 */
export async function syncDue(db: Db, client: EnableBankingClient, now = new Date()) {
	await db
		.update(bankConnections)
		.set({ status: 'expired', lastError: 'The consent has ended. Renew it to keep syncing.' })
		.where(and(eq(bankConnections.status, 'active'), lt(bankConnections.validUntil, now)));
	const due = await db
		.select({ id: bankConnections.id, lastSyncAt: bankConnections.lastSyncAt })
		.from(bankConnections)
		.where(eq(bankConnections.status, 'active'));
	let inserted = 0;
	const errors: string[] = [];
	let synced = 0;
	for (const c of due) {
		if (c.lastSyncAt && now.getTime() - c.lastSyncAt.getTime() < SYNC_EVERY_HOURS * 3_600_000)
			continue;
		try {
			const r = await syncConnection(db, client, c.id, now);
			inserted += r.reduce((s, x) => s + x.inserted, 0);
			synced++;
		} catch (e) {
			errors.push((e as Error).message);
		}
	}
	return { synced, inserted, errors };
}

// ---------------------------------------------------------------------------
// Consent reminders (4.3)
// ---------------------------------------------------------------------------

/** Alerts for consents that end soon or have ended (shown with the other alerts). */
export async function consentAlerts(db: Db, now = new Date()): Promise<DetectedAlert[]> {
	const conns = await db
		.select()
		.from(bankConnections)
		.where(inArray(bankConnections.status, ['active', 'expired']));
	const out: DetectedAlert[] = [];
	for (const c of conns) {
		const days = daysLeft(c.validUntil, now);
		const ended = c.status === 'expired' || (days !== null && days < 0);
		if (!ended && (days === null || days > CONSENT_WARN_DAYS)) continue;
		const until = c.validUntil ? isoDate(c.validUntil) : isoDate(now);
		out.push({
			key: `consent:${c.id}:${until}:${ended ? 'ended' : 'soon'}`,
			type: 'consent_expiring',
			severity: ended || (days ?? 0) <= CONSENT_CRITICAL_DAYS ? 'critical' : 'warning',
			date: until,
			title: ended
				? `${c.aspspName} sync has stopped`
				: `${c.aspspName} sync ends in ${days} day${days === 1 ? '' : 's'}`,
			detail: ended
				? 'The bank consent has ended or was withdrawn. Renew it on the Bank sync page; until then, import exports by hand.'
				: `The bank consent runs until ${until}. Renew it on the Bank sync page to keep syncing.`,
			href: BANK_SYNC_HREF,
			transactionId: null,
			accountId: null,
			amountCents: null
		});
	}
	return out;
}
