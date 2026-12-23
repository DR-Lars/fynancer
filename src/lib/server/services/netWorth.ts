import { sql } from 'drizzle-orm';
import type { Db } from '../db';
import { positionSnapshots, transactions } from '../db/schema';
import { balanceSeries } from './balances';

const monthEnd = (ym: string) => {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
};

/** The newest data point: last transaction or last portfolio snapshot, whichever is later. */
export async function newestDataDate(db: Db): Promise<string> {
	const [range] = await db
		.select({ last: sql<string | null>`max(${transactions.bookingDate})::text` })
		.from(transactions);
	const [snap] = await db
		.select({ last: sql<string | null>`max(${positionSnapshots.date})::text` })
		.from(positionSnapshots);
	return (
		[range?.last, snap?.last]
			.filter((d): d is string => !!d)
			.sort()
			.at(-1) ?? new Date().toISOString().slice(0, 10)
	);
}

/**
 * Net worth at the end of each of the last `months` months (the last point is the newest
 * data). Business accounts are shown, but not counted in your personal net worth.
 */
export async function netWorth(db: Db, months: number) {
	const last = await newestDataDate(db);
	const dates: string[] = [];
	const d = new Date(last.slice(0, 7) + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() - (months - 1));
	for (let i = 0; i < months; i++) {
		const ym = d.toISOString().slice(0, 7);
		dates.push(i === months - 1 ? last : monthEnd(ym));
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	const series = await balanceSeries(db, dates);
	const points = dates.map((date, i) => {
		const parts = series.map((s) => ({
			label: s.name,
			cents: s.values[i],
			note:
				s.role === 'business' ? 'business, not counted' : s.estimated[i] ? 'invested' : undefined,
			counted: s.role !== 'business'
		}));
		const knownParts = parts.filter((p) => p.cents !== null && p.counted);
		return {
			date,
			cents: knownParts.length ? knownParts.reduce((s, p) => s + p.cents!, 0) : null,
			details: parts.map(({ counted: _, ...p }) => p)
		};
	});
	return {
		points,
		series: series.map((s) => ({
			name: s.name,
			type: s.type,
			business: s.role === 'business',
			latest: s.values.at(-1),
			estimated: s.estimated.at(-1),
			known: s.values.some((v) => v !== null)
		}))
	};
}
