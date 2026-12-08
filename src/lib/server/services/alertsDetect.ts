/**
 * Pure alert detection on transactions and recurring series (no database). See detectAlerts().
 * Alerts that need other services (envelopes, budgets, pension) are added in alerts.ts.
 */
import { formatCents, formatDate } from '../../format';
import { normaliseName } from './recurringDetect';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type { AlertType } from '../../alerts';
import type { AlertType } from '../../alerts';

export interface DetectedAlert {
	key: string;
	type: AlertType;
	severity: AlertSeverity;
	date: string;
	title: string;
	detail: string | null;
	href: string | null;
	transactionId: number | null;
	accountId: number | null;
	amountCents: number | null;
}

/** Thresholds, editable on the alerts page (stored in settings under "alerts"). */
export interface AlertSettings {
	/** Only alert about things in the last N days of the imported data. */
	lookbackDays: number;
	/** "Unusually large": more than N × the usual amount for this counterparty… */
	largeMultiplier: number;
	/** …and at least this much more than usual (cents). */
	largeMinExtraCents: number;
	/** "New counterparty": first payment to someone, from this amount (cents). */
	newCounterpartyMinCents: number;
	/** "Possible duplicate": same counterparty and amount within N days… */
	duplicateDays: number;
	/** …from this amount (cents); small card payments repeat all the time. */
	duplicateMinCents: number;
	/** "Price went up": from this increase in percent. */
	priceUpMinPct: number;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
	lookbackDays: 90,
	largeMultiplier: 3,
	largeMinExtraCents: 5000,
	newCounterpartyMinCents: 25000,
	duplicateDays: 3,
	duplicateMinCents: 1000,
	priceUpMinPct: 3
};

export interface AlertTransaction {
	id: number;
	accountId: number;
	accountName: string;
	bookingDate: string;
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	description: string | null;
	transactionType: string | null;
	status: 'booked' | 'rejected';
	statusReason: string | null;
	balanceAfterCents: number | null;
	/** Money between own accounts: never "spending". */
	isTransfer: boolean;
}

export interface AlertSeries {
	key: string;
	accountId: number;
	accountName: string;
	direction: 'in' | 'out';
	label: string;
	interval: string;
	lastAmountCents: number;
	previousAmountCents: number | null;
	lastDate: string;
	nextDate: string;
	status: 'active' | 'late' | 'ended';
	isTransfer: boolean;
	/** The transaction of the last payment. */
	lastTransactionId: number | null;
}

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(d + 'T00:00:00Z');
export const addDays = (d: string, n: number) =>
	new Date(toTime(d) + n * DAY).toISOString().slice(0, 10);

/** Who a payment is to: the IBAN, else the cleaned-up name. Null when nothing identifies it. */
function counterpartyKey(t: AlertTransaction): string | null {
	if (t.counterpartyIban) return `iban:${t.counterpartyIban}`;
	const name = t.counterpartyName ? normaliseName(t.counterpartyName) : '';
	return name ? `name:${name}` : null;
}

function labelOf(t: AlertTransaction): string {
	return t.counterpartyName ?? t.counterpartyIban ?? t.description ?? t.transactionType ?? '?';
}

function median(xs: number[]): number {
	const s = [...xs].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const euro = (cents: number) => formatCents(Math.abs(cents));

/**
 * Finds breaks in an account's balance chain: every row's balance before it (balance after −
 * amount) should be the balance after some other row. Banks don't always export rows in date
 * order, so this doesn't rely on any order: a balance-before that no other row ends on starts a
 * new piece of the chain. The oldest piece is the start of the data; every other piece means
 * rows are missing just before it. Returns the first row of each such piece.
 */
export function balanceBreaks(rows: AlertTransaction[]): AlertTransaction[] {
	const withBalance = rows
		.filter((r) => r.status === 'booked' && r.balanceAfterCents !== null)
		.sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id - b.id);
	if (withBalance.length < 2) return [];

	// How many rows end on each balance; each one can be followed by one row.
	const endsOn = new Map<number, number>();
	for (const r of withBalance)
		endsOn.set(r.balanceAfterCents!, (endsOn.get(r.balanceAfterCents!) ?? 0) + 1);
	const starts: AlertTransaction[] = [];
	for (const r of withBalance) {
		const before = r.balanceAfterCents! - r.amountCents;
		const n = endsOn.get(before) ?? 0;
		if (n > 0) endsOn.set(before, n - 1);
		else starts.push(r);
	}
	// The oldest start is simply where the data begins.
	return starts.slice(1);
}

/**
 * Alerts from transactions and recurring series, for the last `lookbackDays` of the data
 * (`dataEnd` = newest imported day). Earlier history is only used to learn what's normal.
 */
export function detectAlerts(
	txs: AlertTransaction[],
	series: AlertSeries[],
	dataEnd: string,
	s: AlertSettings = DEFAULT_ALERT_SETTINGS
): DetectedAlert[] {
	const since = addDays(dataEnd, -s.lookbackDays);
	const out: DetectedAlert[] = [];
	const txAlert = (
		t: AlertTransaction,
		type: AlertType,
		severity: AlertSeverity,
		title: string,
		detail: string | null
	): DetectedAlert => ({
		key: `${type}:${t.id}`,
		type,
		severity,
		date: t.bookingDate,
		title,
		detail,
		href: `/transactions/${t.id}`,
		transactionId: t.id,
		accountId: t.accountId,
		amountCents: t.amountCents
	});

	const sorted = [...txs].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id - b.id);

	// Refused payments.
	for (const t of sorted) {
		if (t.status !== 'rejected' || t.bookingDate < since) continue;
		out.push(
			txAlert(
				t,
				'refused',
				'critical',
				`Payment of ${euro(t.amountCents)} to ${labelOf(t)} was refused`,
				`${t.accountName}${t.statusReason ? `: ${t.statusReason}` : ''}`
			)
		);
	}

	// Per account: the first day of data (no "new counterparty" alerts in the first 60 days,
	// when everyone is new).
	const firstDay = new Map<number, string>();
	for (const t of sorted) if (!firstDay.has(t.accountId)) firstDay.set(t.accountId, t.bookingDate);

	// Walk payments in date order, keeping what was paid to each counterparty before.
	const history = new Map<string, AlertTransaction[]>();
	const seenCounterparty = new Set<string>();
	for (const t of sorted) {
		if (t.status !== 'booked') continue;
		const key = counterpartyKey(t);
		const isPayment = t.amountCents < 0 && !t.isTransfer;
		if (key && isPayment && t.bookingDate >= since) {
			const amount = -t.amountCents;
			const earlier = history.get(key) ?? [];

			// Unusually large compared to earlier payments to the same counterparty.
			if (earlier.length >= 3) {
				const usual = median(earlier.map((e) => -e.amountCents));
				if (amount > usual * s.largeMultiplier && amount - usual >= s.largeMinExtraCents) {
					out.push(
						txAlert(
							t,
							'large_amount',
							'warning',
							`${euro(amount)} to ${labelOf(t)}, usually ${euro(usual)}`,
							`${(amount / usual).toFixed(1)}× the usual amount over ${earlier.length} earlier payments (${t.accountName}).`
						)
					);
				}
			}

			// First payment ever to this counterparty, for a large amount.
			const warmUp = addDays(firstDay.get(t.accountId)!, 60);
			if (
				!seenCounterparty.has(key) &&
				amount >= s.newCounterpartyMinCents &&
				t.bookingDate >= warmUp
			) {
				out.push(
					txAlert(
						t,
						'new_counterparty',
						'warning',
						`${euro(amount)} to ${labelOf(t)}, a new counterparty`,
						`First payment to them in your data (${t.accountName}).`
					)
				);
			}

			// The same amount to the same counterparty from the same account a few days before.
			if (amount >= s.duplicateMinCents) {
				const twin = [...earlier]
					.reverse()
					.find(
						(e) =>
							e.accountId === t.accountId &&
							e.amountCents === t.amountCents &&
							toTime(t.bookingDate) - toTime(e.bookingDate) <= s.duplicateDays * DAY
					);
				if (twin) {
					out.push(
						txAlert(
							t,
							'duplicate',
							'warning',
							`${euro(amount)} to ${labelOf(t)} twice`,
							`Also paid on ${formatDate(twin.bookingDate)} (${t.accountName}). Check that you weren't charged twice.`
						)
					);
				}
			}
		}
		if (key) {
			seenCounterparty.add(key);
			if (isPayment) history.set(key, [...(history.get(key) ?? []), t]);
		}
	}

	// Recurring payments: price increases and payments or income that didn't arrive.
	for (const r of series) {
		if (r.isTransfer) continue;
		if (
			r.direction === 'out' &&
			r.status !== 'ended' &&
			r.previousAmountCents !== null &&
			r.lastDate >= since
		) {
			const was = -r.previousAmountCents;
			const now = -r.lastAmountCents;
			if (was > 0 && ((now - was) / was) * 100 >= s.priceUpMinPct) {
				out.push({
					key: `price_up:${r.key}:${r.lastDate}`,
					type: 'price_up',
					severity: 'info',
					date: r.lastDate,
					title: `${r.label} went up from ${euro(was)} to ${euro(now)}`,
					detail: `${r.interval} payment, +${(((now - was) / was) * 100).toFixed(0)}% (${r.accountName}).`,
					href: r.lastTransactionId ? `/transactions/${r.lastTransactionId}` : '/recurring',
					transactionId: r.lastTransactionId,
					accountId: r.accountId,
					amountCents: r.lastAmountCents
				});
			}
		}
		if (r.status === 'late') {
			const income = r.direction === 'in';
			out.push({
				key: `late:${r.key}:${r.nextDate}`,
				type: 'late',
				severity: income ? 'warning' : 'info',
				date: r.nextDate,
				title: income
					? `${r.label} (${euro(r.lastAmountCents)}) hasn't come in`
					: `${r.label} (${euro(r.lastAmountCents)}) hasn't been paid`,
				detail: `Expected around ${formatDate(r.nextDate)} (${r.interval}, ${r.accountName}). Not in the imported data yet.`,
				href: '/recurring',
				transactionId: null,
				accountId: r.accountId,
				amountCents: r.lastAmountCents
			});
		}
	}

	// Breaks in the balance chain (only banks that export a balance, e.g. KBC).
	const perAccount = new Map<number, AlertTransaction[]>();
	for (const t of sorted)
		if (t.balanceAfterCents !== null)
			perAccount.set(t.accountId, [...(perAccount.get(t.accountId) ?? []), t]);
	for (const rows of perAccount.values()) {
		for (const next of balanceBreaks(rows)) {
			if (next.bookingDate < since) continue;
			const before = next.balanceAfterCents! - next.amountCents;
			out.push({
				key: `balance_break:${next.id}`,
				type: 'balance_break',
				severity: 'warning',
				date: next.bookingDate,
				title: `Rows seem to be missing in ${next.accountName} before ${formatDate(next.bookingDate)}`,
				detail: `The balance before this transaction (${formatCents(before)}) isn't the balance after any other imported row. Import an export that covers the days before it.`,
				href: `/transactions/${next.id}`,
				transactionId: next.id,
				accountId: next.accountId,
				amountCents: null
			});
		}
	}

	return out.sort((a, b) => b.date.localeCompare(a.date));
}
