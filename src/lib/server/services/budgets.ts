import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { budgets, categories } from '../db/schema';
import { countsPersonal, myAmount, myPart, offBankShares } from './transactions';

export type BudgetScope = 'personal' | 'main';

export interface BudgetLine {
	categoryId: number;
	parentId: number | null;
	name: string;
	budgetCents: number | null;
	/** Spent in the month (positive), including subcategories for a main category. */
	spentCents: number;
	/** Average spent per month over the 3 months before, as a hint for the budget. */
	averageCents: number;
	children: BudgetLine[];
}

const monthStart = (ym: string) => `${ym}-01`;
function monthEnd(ym: string) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
}
function addMonths(ym: string, n: number) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + n);
	return d.toISOString().slice(0, 7);
}

/** Spending per category (splits per part) between two dates, positive cents. */
async function spendingPerCategory(db: Db, from: string, to: string, scope: BudgetScope) {
	const scopeSql =
		scope === 'main'
			? sql`exists (select 1 from accounts a where a.id = "transactions"."account_id" and a.role = 'main')`
			: sql`true`;
	// Your own part only (3.3); costs someone else paid count in the personal scope.
	const rows = await db.execute<{ category_id: number; spent: string }>(sql`
		select category_id, -sum(part) as spent from (
			select tc.category_id, ${myPart(sql`tc.amount_cents`)} as part
			from transactions
			join transaction_categories tc on tc.transaction_id = "transactions"."id"
			join categories c on c.id = tc.category_id
			where ${countsPersonal} and ${scopeSql}
				and c.kind = 'expense'
				and ${myAmount} < 0
				and "transactions"."booking_date" between ${from} and ${to}
			union all
			select o.category_id, o.amount
			from ${offBankShares} o
			join categories c on c.id = o.category_id
			where ${scope === 'personal'} and c.kind = 'expense' and o.date between ${from} and ${to}
		) x
		group by category_id
	`);
	return new Map(rows.map((r) => [Number(r.category_id), Number(r.spent)]));
}

/**
 * Budget overview for one month: every expense category with its budget, what was spent and
 * the average of the 3 months before. Main categories include their subcategories.
 * Scope "personal" counts all personal accounts; "main" only accounts with the main role.
 */
export async function budgetMonth(db: Db, month: string, scope: BudgetScope = 'personal') {
	const cats = await db
		.select({
			id: categories.id,
			parentId: categories.parentId,
			name: categories.name,
			sortOrder: categories.sortOrder
		})
		.from(categories)
		.where(eq(categories.kind, 'expense'))
		.orderBy(categories.sortOrder, categories.name);
	const budgetRows = await db.select().from(budgets);
	const budgetOf = new Map(budgetRows.map((b) => [b.categoryId, b.monthlyCents]));

	const spent = await spendingPerCategory(db, monthStart(month), monthEnd(month), scope);
	const before = await spendingPerCategory(
		db,
		monthStart(addMonths(month, -3)),
		monthEnd(addMonths(month, -1)),
		scope
	);

	const line = (c: (typeof cats)[number], children: BudgetLine[]): BudgetLine => ({
		categoryId: c.id,
		parentId: c.parentId,
		name: c.name,
		budgetCents: budgetOf.get(c.id) ?? null,
		spentCents: (spent.get(c.id) ?? 0) + children.reduce((s, x) => s + x.spentCents, 0),
		averageCents: Math.round(
			((before.get(c.id) ?? 0) + children.reduce((s, x) => s + x.averageCents * 3, 0)) / 3
		),
		children
	});
	const lines = cats
		.filter((c) => c.parentId === null)
		.map((parent) =>
			line(
				parent,
				cats.filter((c) => c.parentId === parent.id).map((c) => line(c, []))
			)
		);

	// Spending without a category isn't in any line.
	const [uncat] = await db.execute<{ spent: string | null }>(sql`
		select -sum(part) as spent from (
			select ${myAmount} as part from transactions
			where ${countsPersonal}
				and ${scope === 'main' ? sql`exists (select 1 from accounts a where a.id = "transactions"."account_id" and a.role = 'main')` : sql`true`}
				and ${myAmount} < 0
				and "transactions"."booking_date" between ${monthStart(month)} and ${monthEnd(month)}
				and not exists (select 1 from transaction_categories tc where tc.transaction_id = "transactions"."id")
			union all
			select o.amount from ${offBankShares} o
			where ${scope === 'personal'} and o.category_id is null
				and o.date between ${monthStart(month)} and ${monthEnd(month)}
		) x
	`);

	// A main category's budget, or the sum of its subcategory budgets when it has none itself.
	const effectiveBudget = (l: BudgetLine) =>
		l.budgetCents ??
		(l.children.some((c) => c.budgetCents !== null)
			? l.children.reduce((s, c) => s + (c.budgetCents ?? 0), 0)
			: null);
	const budgeted = lines.filter((l) => effectiveBudget(l) !== null);
	return {
		month,
		lines: lines.map((l) => ({ ...l, effectiveBudgetCents: effectiveBudget(l) })),
		totalBudgetCents: budgeted.reduce((s, l) => s + effectiveBudget(l)!, 0),
		totalSpentInBudgetedCents: budgeted.reduce((s, l) => s + l.spentCents, 0),
		totalSpentCents: lines.reduce((s, l) => s + l.spentCents, 0) + Number(uncat?.spent ?? 0),
		uncategorisedCents: Number(uncat?.spent ?? 0)
	};
}

export async function setBudget(db: Db, categoryId: number, monthlyCents: number | null) {
	if (monthlyCents === null || monthlyCents <= 0) {
		await db.delete(budgets).where(eq(budgets.categoryId, categoryId));
		return;
	}
	await db
		.insert(budgets)
		.values({ categoryId, monthlyCents })
		.onConflictDoUpdate({ target: budgets.categoryId, set: { monthlyCents } });
}
