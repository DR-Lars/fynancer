/**
 * Pure recurring-payment detection (no database). See detectRecurring().
 */

export type Interval = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type RecurringStatus = 'active' | 'late' | 'ended';

export interface RecurringInput {
	id: number;
	accountId: number;
	bookingDate: string;
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	transactionType: string | null;
	categoryId: number | null;
	/** Money moved between own accounts; detected separately from payments and income. */
	isTransfer?: boolean;
}

export interface DetectedSeries {
	key: string;
	accountId: number;
	direction: 'in' | 'out';
	label: string;
	counterpartyIban: string | null;
	interval: Interval;
	lastAmountCents: number;
	/** Set when the last amount differs from the one before (price change). */
	previousAmountCents: number | null;
	averageAmountCents: number;
	yearlyCents: number;
	occurrences: number;
	firstDate: string;
	lastDate: string;
	nextDate: string;
	status: RecurringStatus;
	isTransfer: boolean;
	categoryId: number | null;
	transactionIds: number[];
}

const INTERVALS: {
	name: Interval;
	days: number;
	tolerance: number;
	perYear: number;
	months: number;
}[] = [
	{ name: 'weekly', days: 7, tolerance: 2, perYear: 52, months: 0 },
	{ name: 'monthly', days: 30.44, tolerance: 5, perYear: 12, months: 1 },
	{ name: 'quarterly', days: 91.3, tolerance: 12, perYear: 4, months: 3 },
	{ name: 'yearly', days: 365.25, tolerance: 20, perYear: 1, months: 12 }
];

/** Minimum number of payments before something counts as recurring. */
const MIN_OCCURRENCES: Record<Interval, number> = {
	weekly: 4,
	monthly: 3,
	quarterly: 3,
	yearly: 2
};
/** Amounts within this factor of each other belong to the same series. */
const AMOUNT_SPREAD = 1.25;

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(d + 'T00:00:00Z');
const toIso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function addInterval(date: string, interval: Interval): string {
	if (interval === 'weekly') return toIso(toTime(date) + 7 * DAY);
	const months = INTERVALS.find((i) => i.name === interval)!.months;
	const [y, m, d] = date.split('-').map(Number);
	const target = new Date(Date.UTC(y, m - 1 + months, 1));
	const lastDay = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	target.setUTCDate(Math.min(d, lastDay));
	return toIso(target.getTime());
}

export function normaliseName(name: string): string {
	return name
		.toLowerCase()
		.replace(/\d+/g, '')
		.replace(/[^a-zÀ-ɏ]+/g, ' ')
		.trim();
}

function groupKeyOf(t: RecurringInput): { key: string; exactAmount: boolean } | null {
	if (t.counterpartyIban) return { key: `iban:${t.counterpartyIban}`, exactAmount: false };
	const name = t.counterpartyName ? normaliseName(t.counterpartyName) : '';
	if (name) return { key: `name:${name}`, exactAmount: false };
	// Nothing identifies the counterparty: only an exact repeating amount (+ type) is a signal.
	return { key: `amount:${t.transactionType ?? ''}:${t.amountCents}`, exactAmount: true };
}

/** Splits a group into clusters of similar amounts (sorted by absolute amount). */
function clusterByAmount(txs: RecurringInput[]): RecurringInput[][] {
	const sorted = [...txs].sort((a, b) => Math.abs(a.amountCents) - Math.abs(b.amountCents));
	const clusters: RecurringInput[][] = [];
	for (const t of sorted) {
		const current = clusters.at(-1);
		if (current && Math.abs(t.amountCents) <= Math.abs(current[0].amountCents) * AMOUNT_SPREAD) {
			current.push(t);
		} else {
			clusters.push([t]);
		}
	}
	return clusters;
}

function median(xs: number[]): number {
	const s = [...xs].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Splits date-sorted rows into runs whose consecutive gaps all fit the interval, and returns
 * the most recent run that is long enough. Older stray payments before a run, or a one-off
 * payment after a series stopped, don't break detection.
 */
function latestRun<T extends { bookingDate: string }>(
	rows: T[],
	interval: (typeof INTERVALS)[number],
	minimum: number
): T[] | null {
	const runs: T[][] = [];
	for (const r of rows) {
		const run = runs.at(-1);
		const prev = run?.at(-1);
		const gap = prev ? (toTime(r.bookingDate) - toTime(prev.bookingDate)) / DAY : null;
		if (run && gap !== null && Math.abs(gap - interval.days) <= interval.tolerance) run.push(r);
		else runs.push([r]);
	}
	for (let i = runs.length - 1; i >= 0; i--) if (runs[i].length >= minimum) return runs[i];
	return null;
}

/**
 * Finds recurring payments and income.
 *
 * Transactions are grouped per account and direction by counterparty (IBAN, else name).
 * Without a counterparty only an exactly repeating amount counts. Each group is split into
 * clusters of similar amounts (within 25 %), and a cluster is recurring when at least 75 % of
 * the gaps between its dates fit one interval (weekly / monthly / quarterly / yearly).
 *
 * `dataEnd` is the last imported date per account: a series is "late" when its next date
 * has passed by more than the tolerance, and "ended" when more than one full interval has
 * passed without a payment.
 */
export function detectRecurring(
	txs: RecurringInput[],
	dataEnd: Map<number, string>,
	dismissed: Set<string> = new Set()
): DetectedSeries[] {
	const groups = new Map<string, { txs: RecurringInput[]; exact: boolean }>();
	for (const t of txs) {
		if (t.amountCents === 0) continue;
		const g = groupKeyOf(t);
		if (!g) continue;
		const dir = t.amountCents < 0 ? 'out' : 'in';
		const key = `${t.accountId}|${dir}${t.isTransfer ? '|transfer' : ''}|${g.key}`;
		const entry = groups.get(key) ?? { txs: [], exact: g.exactAmount };
		entry.txs.push(t);
		groups.set(key, entry);
	}

	const result: DetectedSeries[] = [];
	const usedKeys = new Set<string>();
	for (const [groupKey, group] of groups) {
		const clusters = group.exact ? [group.txs] : clusterByAmount(group.txs);
		for (const cluster of clusters) {
			const sorted = [...cluster].sort(
				(a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id - b.id
			);
			// Pick the interval with the longest recent run; on a tie, the run that ends last.
			let best: { interval: (typeof INTERVALS)[number]; rows: RecurringInput[] } | null = null;
			for (const interval of INTERVALS) {
				const run = latestRun(
					sorted,
					interval,
					MIN_OCCURRENCES[interval.name] + (group.exact ? 1 : 0)
				);
				if (!run) continue;
				const better =
					!best ||
					run.length > best.rows.length ||
					(run.length === best.rows.length &&
						run.at(-1)!.bookingDate > best.rows.at(-1)!.bookingDate);
				if (better) best = { interval, rows: run };
			}
			if (!best) continue;
			const { interval, rows } = best;

			const amounts = rows.map((r) => r.amountCents);
			const bucket = Math.round(Math.log(Math.abs(median(amounts))) / Math.log(AMOUNT_SPREAD));
			// Two amount clusters of one counterparty can round to the same bucket (e.g. a price
			// that rose in steps). Clusters come smallest first, so the suffix stays stable.
			let key = `${groupKey}|${bucket}`;
			for (let n = 2; usedKeys.has(key); n++) key = `${groupKey}|${bucket}~${n}`;
			usedKeys.add(key);
			if (dismissed.has(key)) continue;

			const last = rows.at(-1)!;
			const prev = rows.at(-2)!;
			const nextDate = addInterval(last.bookingDate, interval.name);
			const end = dataEnd.get(last.accountId) ?? last.bookingDate;
			const overdueDays = (toTime(end) - toTime(nextDate)) / DAY;
			const status: RecurringStatus =
				overdueDays <= interval.tolerance
					? 'active'
					: overdueDays <= interval.days + interval.tolerance
						? 'late'
						: 'ended';

			const categoryCounts = new Map<number, number>();
			for (const r of rows)
				if (r.categoryId)
					categoryCounts.set(r.categoryId, (categoryCounts.get(r.categoryId) ?? 0) + 1);
			const categoryId = [...categoryCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

			const average = Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length);
			result.push({
				key,
				accountId: last.accountId,
				direction: last.amountCents < 0 ? 'out' : 'in',
				label:
					last.counterpartyName ??
					(last.counterpartyIban
						? formatIban(last.counterpartyIban)
						: (last.transactionType ?? 'Unknown counterparty')),
				counterpartyIban: last.counterpartyIban,
				interval: interval.name,
				lastAmountCents: last.amountCents,
				previousAmountCents: prev.amountCents !== last.amountCents ? prev.amountCents : null,
				averageAmountCents: average,
				yearlyCents: last.amountCents * interval.perYear,
				occurrences: rows.length,
				firstDate: rows[0].bookingDate,
				lastDate: last.bookingDate,
				nextDate,
				status,
				isTransfer: !!last.isTransfer,
				categoryId,
				transactionIds: rows.map((r) => r.id)
			});
		}
	}
	return result.sort((a, b) => Math.abs(b.yearlyCents) - Math.abs(a.yearlyCents));
}

function formatIban(iban: string): string {
	return iban.replace(/(.{4})/g, '$1 ').trim();
}
