import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	alerts,
	recurringOccurrences,
	recurringSeries,
	transactions
} from '../db/schema';
import { formatCents } from '../../format';
import {
	addDays,
	DEFAULT_ALERT_SETTINGS,
	detectAlerts,
	type AlertSettings,
	type AlertTransaction,
	type DetectedAlert
} from './alertsDetect';
import { isTransferSql } from './transactions';
import { accountEnvelopes, pensionYears } from './savings';
import { budgetMonth } from './budgets';
import { getSettings, saveSettings } from './settings';
import { consentAlerts } from './bankSync';

const SETTINGS_KEY = 'alerts';

export const alertSettings = (db: Db) =>
	getSettings<AlertSettings>(db, SETTINGS_KEY, DEFAULT_ALERT_SETTINGS);

export async function saveAlertSettings(db: Db, s: AlertSettings) {
	await saveSettings(db, SETTINGS_KEY, s);
	await refreshAlerts(db);
}

const monthOf = (d: string) => d.slice(0, 7);
function monthsBetween(from: string, to: string): string[] {
	const out: string[] = [];
	const d = new Date(from + '-01T00:00:00Z');
	while (d.toISOString().slice(0, 7) <= to) {
		out.push(d.toISOString().slice(0, 7));
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return out;
}
function monthEnd(ym: string) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
}
const euro = (cents: number) => formatCents(Math.abs(cents));
const monthName = (ym: string) =>
	new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});

/** Alerts that come from the envelopes, budgets and pension savings. */
async function savingsAndBudgetAlerts(
	db: Db,
	dataEnd: string,
	since: string
): Promise<DetectedAlert[]> {
	const out: DetectedAlert[] = [];
	const lastMonth = monthOf(dataEnd);
	const months = monthsBetween(monthOf(since), lastMonth);
	// A month is complete when the data goes past its last day (or reaches it).
	const complete = (m: string) => monthEnd(m) <= dataEnd;

	const envelopes = await accountEnvelopes(db, lastMonth, months.length);
	for (const e of envelopes) {
		// Months before anything happened on (or towards) the account don't count.
		const firstActive = e.months.findIndex((m) => m.inFromOwn || m.outToOwn || m.income || m.spent);
		if (firstActive < 0) continue;
		for (const m of e.months.slice(firstActive)) {
			if (e.role === 'long_term' && m.spent < 0) {
				out.push({
					key: `long_term_spent:${e.id}:${m.month}`,
					type: 'long_term_spent',
					severity: 'warning',
					date: complete(m.month) ? monthEnd(m.month) : dataEnd,
					title: `${euro(m.spent)} paid directly from ${e.name} in ${monthName(m.month)}`,
					detail:
						'This is your long-term savings account: paid from it, not moved to another account first. A fund purchase or a pension savings payment? Link it to that account on the transaction.',
					href: `/transactions?account=${e.id}&from=${m.month}-01&to=${monthEnd(m.month)}&direction=out`,
					transactionId: null,
					accountId: e.id,
					amountCents: m.spent
				});
			}
			if (
				e.targetCents &&
				(e.role === 'short_term' || e.role === 'long_term') &&
				complete(m.month) &&
				m.putAside < e.targetCents
			) {
				out.push({
					key: `below_target:${e.id}:${m.month}`,
					type: 'below_target',
					severity: 'info',
					date: monthEnd(m.month),
					title:
						m.putAside < 0
							? `${euro(m.putAside)} taken out of ${e.name} in ${monthName(m.month)}, while the target is ${euro(e.targetCents)} a month`
							: `${euro(m.putAside)} put aside in ${e.name} in ${monthName(m.month)}, target ${euro(e.targetCents)} a month`,
					detail: `${euro(e.targetCents - m.putAside)} short of your monthly target.`,
					href: '/envelopes',
					transactionId: null,
					accountId: e.id,
					amountCents: m.putAside
				});
			}
		}
	}

	for (const m of months) {
		const b = await budgetMonth(db, m);
		const over = (categoryId: number, name: string, budget: number | null, spent: number): void => {
			if (budget === null || spent <= budget) return;
			out.push({
				key: `over_budget:${categoryId}:${m}`,
				type: 'over_budget',
				severity: 'warning',
				date: complete(m) ? monthEnd(m) : dataEnd,
				title: `${name}: ${euro(spent)} spent in ${monthName(m)}, budget ${euro(budget)}`,
				detail: `${euro(spent - budget)} over budget${complete(m) ? '' : " and the month isn't over yet"}.`,
				href: `/budgets?month=${m}`,
				transactionId: null,
				accountId: null,
				amountCents: -spent
			});
		};
		for (const l of b.lines) {
			over(l.categoryId, l.name, l.effectiveBudgetCents, l.spentCents);
			for (const c of l.children)
				over(c.categoryId, `${l.name} › ${c.name}`, c.budgetCents, c.spentCents);
		}
	}

	// Pension savings: more than one monthly instalment behind a steady pace to the yearly maximum.
	const year = Number(dataEnd.slice(0, 4));
	const monthNo = Number(dataEnd.slice(5, 7));
	for (const p of await pensionYears(db, year)) {
		if (!p.capCents || monthNo < 2) continue;
		const expected = Math.round((p.capCents * monthNo) / 12);
		const instalment = Math.round(p.capCents / 12);
		if (p.paidCents + instalment > expected) continue;
		out.push({
			key: `pension_behind:${p.accountId}:${lastMonth}`,
			type: 'pension_behind',
			severity: 'info',
			date: dataEnd,
			title: `${p.name}: ${euro(p.paidCents)} paid in ${year}, ${euro(expected)} expected by now`,
			detail: `To reach the ${euro(p.capCents)} maximum, ${euro(p.capCents - p.paidCents)} still has to go in before 31 December. Payments that aren't linked yet don't count: link them on the transaction.`,
			href: '/envelopes',
			transactionId: null,
			accountId: p.accountId,
			amountCents: p.paidCents
		});
	}
	return out;
}

/** Recomputes all alerts (called from refreshDerived). Seen and dismissed are kept per key. */
export async function refreshAlerts(db: Db): Promise<number> {
	const s = await alertSettings(db);
	const [end] = await db
		.select({ d: sql<string | null>`max(${transactions.bookingDate})::text` })
		.from(transactions);
	// Without data only the bank sync reminders remain.
	if (!end?.d) return saveAlerts(db, await consentAlerts(db));
	const dataEnd = end.d;
	const since = addDays(dataEnd, -s.lookbackDays);

	// All accounts, business ones too: a refused payment or a double charge matters there as well.
	// Budgets and envelopes (below) are personal only.
	const txs = (await db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			accountName: accounts.name,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents,
			counterpartyIban: transactions.counterpartyIban,
			counterpartyName: transactions.counterpartyName,
			description: transactions.description,
			transactionType: transactions.transactionType,
			status: transactions.status,
			statusReason: transactions.statusReason,
			balanceAfterCents: transactions.balanceAfterCents,
			isTransfer: sql<boolean>`${isTransferSql}`
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))) as AlertTransaction[];

	const series = await db
		.select({
			key: recurringSeries.key,
			accountId: recurringSeries.accountId,
			accountName: accounts.name,
			direction: recurringSeries.direction,
			label: recurringSeries.label,
			interval: recurringSeries.interval,
			lastAmountCents: recurringSeries.lastAmountCents,
			previousAmountCents: recurringSeries.previousAmountCents,
			lastDate: recurringSeries.lastDate,
			nextDate: recurringSeries.nextDate,
			status: recurringSeries.status,
			isTransfer: recurringSeries.isTransfer,
			lastTransactionId: sql<number | null>`(
				select o.transaction_id from ${recurringOccurrences} o join transactions t on t.id = o.transaction_id
				where o.series_id = ${recurringSeries.id} order by t.booking_date desc, t.id desc limit 1
			)`.mapWith((v) => (v === null ? null : Number(v)))
		})
		.from(recurringSeries)
		.innerJoin(accounts, eq(accounts.id, recurringSeries.accountId));

	const found = [
		...detectAlerts(txs, series, dataEnd, s),
		...(await savingsAndBudgetAlerts(db, dataEnd, since)),
		...(await consentAlerts(db))
	];
	return saveAlerts(db, found);
}

/** Replaces the stored alerts by `found`, keeping status (seen, dismissed) per key. */
async function saveAlerts(db: Db, found: DetectedAlert[]): Promise<number> {
	const byKey = new Map(found.map((a) => [a.key, a]));
	await db.transaction(async (tx) => {
		const keys = [...byKey.keys()];
		if (keys.length) await tx.delete(alerts).where(notInArray(alerts.key, keys));
		else await tx.delete(alerts);
		for (const a of byKey.values()) {
			const { key, ...values } = a;
			await tx
				.insert(alerts)
				.values({ key, ...values })
				.onConflictDoUpdate({ target: alerts.key, set: values });
		}
	});
	return byKey.size;
}

export type AlertView = 'open' | 'dismissed' | 'all';

export async function listAlerts(db: Db, view: AlertView = 'open', limit = 500) {
	const where =
		view === 'open'
			? inArray(alerts.status, ['new', 'seen'])
			: view === 'dismissed'
				? eq(alerts.status, 'dismissed')
				: undefined;
	return db
		.select({
			id: alerts.id,
			key: alerts.key,
			type: alerts.type,
			severity: alerts.severity,
			date: alerts.date,
			title: alerts.title,
			detail: alerts.detail,
			href: alerts.href,
			amountCents: alerts.amountCents,
			status: alerts.status,
			accountName: accounts.name
		})
		.from(alerts)
		.leftJoin(accounts, eq(accounts.id, alerts.accountId))
		.where(where)
		.orderBy(
			sql`case ${alerts.status} when 'new' then 0 else 1 end`,
			desc(alerts.date),
			sql`case ${alerts.severity} when 'critical' then 0 when 'warning' then 1 else 2 end`,
			alerts.id
		)
		.limit(limit);
}

export async function newAlertCount(db: Db): Promise<number> {
	const [r] = await db
		.select({ n: sql<number>`count(*)`.mapWith(Number) })
		.from(alerts)
		.where(eq(alerts.status, 'new'));
	return r?.n ?? 0;
}

export async function setAlertStatus(
	db: Db,
	ids: number[],
	status: 'new' | 'seen' | 'dismissed'
): Promise<void> {
	if (!ids.length) return;
	await db.update(alerts).set({ status }).where(inArray(alerts.id, ids));
}

/** Marks every new alert as seen. */
export async function markAllSeen(db: Db): Promise<void> {
	await db
		.update(alerts)
		.set({ status: 'seen' })
		.where(and(eq(alerts.status, 'new')));
}
