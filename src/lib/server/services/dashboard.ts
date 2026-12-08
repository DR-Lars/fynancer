import { sql } from 'drizzle-orm';
import type { Db } from '../db';
import { countsInTotals } from './transactions';
import { categories, transactionCategories, transactions } from '../db/schema';

export interface MonthTotals {
	month: string; // YYYY-MM
	incomeCents: number;
	expenseCents: number; // negative
}

/** Income and spending per calendar month, without transfers and refused payments. */
export async function monthlyTotals(db: Db, from: string, to: string): Promise<MonthTotals[]> {
	const rows = await db.execute<{ month: string; income: string; expense: string }>(sql`
		select to_char(${transactions.bookingDate}, 'YYYY-MM') as month,
			coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} > 0), 0) as income,
			coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} < 0), 0) as expense
		from ${transactions}
		where ${countsInTotals} and ${transactions.bookingDate} between ${from} and ${to}
		group by 1 order by 1
	`);
	const byMonth = new Map(rows.map((r) => [r.month, r]));

	// Every month in the range, also the empty ones, so the chart has no gaps.
	const out: MonthTotals[] = [];
	const d = new Date(from.slice(0, 7) + '-01T00:00:00Z');
	const end = to.slice(0, 7);
	while (d.toISOString().slice(0, 7) <= end) {
		const m = d.toISOString().slice(0, 7);
		const r = byMonth.get(m);
		out.push({
			month: m,
			incomeCents: Number(r?.income ?? 0),
			expenseCents: Number(r?.expense ?? 0)
		});
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return out;
}

export interface CategorySpend {
	categoryId: number | null;
	name: string;
	cents: number; // positive = money spent
}

/** Spending per main category (splits counted per part). Uncategorised spending is one bucket. */
export async function spendingByCategory(
	db: Db,
	from: string,
	to: string
): Promise<CategorySpend[]> {
	const rows = await db.execute<{ id: number | null; name: string; spent: string }>(sql`
		select coalesce(p.id, c.id) as id,
			coalesce(p.name, c.name, 'Uncategorised') as name,
			-sum(coalesce(tc.amount_cents, ${transactions.amountCents})) as spent
		from ${transactions}
		left join ${transactionCategories} tc on tc.transaction_id = ${transactions.id}
		left join ${categories} c on c.id = tc.category_id
		left join ${categories} p on p.id = c.parent_id
		where ${countsInTotals}
			and ${transactions.amountCents} < 0
			and ${transactions.bookingDate} between ${from} and ${to}
		group by 1, 2
		having sum(coalesce(tc.amount_cents, ${transactions.amountCents})) < 0
		order by 3 desc
	`);
	return rows.map((r) => ({ categoryId: r.id, name: r.name, cents: Number(r.spent) }));
}

/** Last date with data, so "this month" makes sense for imported history. */
export async function lastTransactionDate(db: Db): Promise<string | null> {
	const [r] = await db.execute<{ d: string | null }>(
		sql`select max(${transactions.bookingDate})::text as d from ${transactions}`
	);
	return r?.d ?? null;
}
