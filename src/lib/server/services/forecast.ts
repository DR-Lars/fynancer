import type { Db } from '../db';
import { addInterval, type Interval } from './recurringDetect';
import { currentBalances } from './balances';
import { listRecurring } from './recurring';
import { listAccounts } from './accounts';

export interface ForecastItem {
	date: string;
	label: string;
	accountName: string;
	amountCents: number;
	late: boolean;
}

export interface ForecastPoint {
	date: string;
	cents: number;
}

const monthEnd = (iso: string, plus = 0) => {
	const d = new Date(iso.slice(0, 7) + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1 + plus, 0);
	return d.toISOString().slice(0, 10);
};

/** Pure: expand series into dated items between `from` (exclusive) and `to` (inclusive). */
export function expandSeries(
	series: { nextDate: string; interval: Interval; lastAmountCents: number; status: string }[],
	from: string,
	to: string
): { date: string; amountCents: number; late: boolean; index: number }[] {
	const out: { date: string; amountCents: number; late: boolean; index: number }[] = [];
	series.forEach((s, index) => {
		if (s.status === 'ended') return;
		let date = s.nextDate;
		// A late payment is still expected: put it on the first forecast day.
		if (date <= from) {
			out.push({ date: addDay(from), amountCents: s.lastAmountCents, late: true, index });
			date = addInterval(date, s.interval);
			while (date <= from) date = addInterval(date, s.interval);
		}
		while (date <= to) {
			out.push({ date, amountCents: s.lastAmountCents, late: false, index });
			date = addInterval(date, s.interval);
		}
	});
	return out.sort((a, b) => a.date.localeCompare(b.date));
}

function addDay(iso: string) {
	return new Date(Date.parse(iso + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
}

/**
 * Expected balance of all cash accounts with a known balance, from the last imported date
 * to the end of this month and the next `months` months, using the detected recurring
 * payments and income. Transfers between own accounts are not in the recurring list, so
 * the total is reliable; the per-account split ignores them.
 */
export async function forecast(db: Db, months = 3) {
	const [balances, series, accounts] = await Promise.all([
		currentBalances(db),
		listRecurring(db),
		listAccounts(db)
	]);
	// Personal cash accounts only; business accounts are looked at separately.
	const personalCash = accounts.filter(
		(a) => a.isOwn && a.type !== 'investment' && a.role !== 'business'
	);
	const cash = personalCash.filter((a) => balances.has(a.id));
	if (!cash.length) return null;

	const start = cash
		.map((a) => balances.get(a.id)!.date)
		.sort()
		.at(-1)!;
	const ends = Array.from({ length: months + 1 }, (_, i) => monthEnd(start, i));
	const horizon = ends.at(-1)!;

	const cashIds = new Set(cash.map((a) => a.id));
	const relevant = series.filter((s) => cashIds.has(s.accountId));
	const items = expandSeries(relevant, start, horizon).map((i) => ({
		date: i.date,
		label: relevant[i.index].isTransfer
			? `${relevant[i.index].label} (transfer)`
			: relevant[i.index].label,
		accountName: relevant[i.index].accountName,
		amountCents: i.amountCents,
		late: i.late
	})) satisfies ForecastItem[];

	const startCents = cash.reduce((s, a) => s + balances.get(a.id)!.cents, 0);
	// Daily running total to find the lowest point, plus the month-end values.
	let running = startCents;
	let lowest: ForecastPoint = { date: start, cents: startCents };
	for (const i of items) {
		running += i.amountCents;
		if (running < lowest.cents) lowest = { date: i.date, cents: running };
	}
	const monthEnds: ForecastPoint[] = ends.map((d) => ({
		date: d,
		cents: startCents + items.filter((i) => i.date <= d).reduce((s, i) => s + i.amountCents, 0)
	}));

	return {
		start,
		startCents,
		accounts: cash.map((a) => ({
			name: a.name,
			cents: balances.get(a.id)!.cents,
			date: balances.get(a.id)!.date
		})),
		monthEnds,
		lowest,
		items,
		missingBalance: accounts
			.filter((a) => a.isOwn && a.type !== 'investment' && !balances.has(a.id))
			.map((a) => a.name)
	};
}
