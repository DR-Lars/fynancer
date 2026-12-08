import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { categories, rules, transactionCategories } from '../db/schema';

export type CategoryKind = (typeof categories.$inferSelect)['kind'];
export const INTERNAL_TRANSFER_KEY = 'internal-transfer';

interface Seed {
	name: string;
	kind: CategoryKind;
	systemKey?: string;
	children?: (string | { name: string; systemKey?: string })[];
}

/** The starting tree. Everything except the internal-transfer category can be renamed or deleted. */
export const DEFAULT_CATEGORIES: Seed[] = [
	{
		name: 'Income',
		kind: 'income',
		children: ['Salary', 'Refunds', 'Gifts received', 'Interest & dividends', 'Other income']
	},
	{
		name: 'Housing',
		kind: 'expense',
		children: ['Rent / mortgage', 'Energy', 'Water', 'Internet & phone', 'Maintenance']
	},
	{ name: 'Food', kind: 'expense', children: ['Groceries', 'Restaurants & bars', 'Takeaway'] },
	{
		name: 'Transport',
		kind: 'expense',
		children: ['Fuel', 'Public transport', 'Car maintenance', 'Parking & tolls']
	},
	{ name: 'Subscriptions', kind: 'expense', children: ['Streaming', 'Software', 'Memberships'] },
	{ name: 'Shopping', kind: 'expense', children: ['Clothing', 'Electronics', 'Household'] },
	{ name: 'Health', kind: 'expense', children: ['Doctor & pharmacy', 'Health insurance'] },
	{ name: 'Leisure', kind: 'expense', children: ['Hobbies', 'Travel', 'Going out', 'Sports'] },
	{
		name: 'Financial',
		kind: 'expense',
		children: ['Bank fees', 'Taxes', 'Insurance', 'Cash withdrawal']
	},
	{ name: 'Gifts & donations', kind: 'expense', children: ['Gifts', 'Donations'] },
	{ name: 'Other expenses', kind: 'expense' },
	{
		name: 'Transfers',
		kind: 'transfer',
		children: [{ name: 'Between own accounts', systemKey: INTERNAL_TRANSFER_KEY }]
	}
];

/** Seeds the default tree on an empty table, and always makes sure the system categories exist. */
export async function ensureDefaultCategories(db: Db): Promise<void> {
	const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(categories);
	if (count === 0) {
		await db.transaction(async (tx) => {
			for (const [i, seed] of DEFAULT_CATEGORIES.entries()) {
				const [parent] = await tx
					.insert(categories)
					.values({ name: seed.name, kind: seed.kind, systemKey: seed.systemKey, sortOrder: i })
					.returning({ id: categories.id });
				const children = (seed.children ?? []).map((c, j) => {
					const child = typeof c === 'string' ? { name: c } : c;
					return { ...child, kind: seed.kind, parentId: parent.id, sortOrder: j };
				});
				if (children.length) await tx.insert(categories).values(children);
			}
		});
	}
	await internalTransferCategoryId(db);
}

/** Id of the built-in "Between own accounts" category, created if it was deleted. */
export async function internalTransferCategoryId(db: Db): Promise<number> {
	const [found] = await db
		.select({ id: categories.id })
		.from(categories)
		.where(eq(categories.systemKey, INTERNAL_TRANSFER_KEY));
	if (found) return found.id;
	const [created] = await db
		.insert(categories)
		.values({
			name: 'Between own accounts',
			kind: 'transfer',
			systemKey: INTERNAL_TRANSFER_KEY,
			sortOrder: 999
		})
		.onConflictDoNothing()
		.returning({ id: categories.id });
	return created?.id ?? internalTransferCategoryId(db);
}

export interface CategoryOption {
	id: number;
	parentId: number | null;
	name: string;
	/** "Food › Groceries" */
	label: string;
	kind: CategoryKind;
	systemKey: string | null;
	transactionCount: number;
	ruleCount: number;
}

/** Flat list in tree order (parent, then its children), with display labels. */
export async function listCategories(db: Db): Promise<CategoryOption[]> {
	const counts = db
		.select({
			categoryId: transactionCategories.categoryId,
			n: sql<number>`count(distinct ${transactionCategories.transactionId})::int`.as('n')
		})
		.from(transactionCategories)
		.groupBy(transactionCategories.categoryId)
		.as('counts');
	const ruleCounts = db
		.select({ categoryId: rules.categoryId, n: sql<number>`count(*)::int`.as('rn') })
		.from(rules)
		.groupBy(rules.categoryId)
		.as('rule_counts');

	const rows = await db
		.select({
			id: categories.id,
			parentId: categories.parentId,
			name: categories.name,
			kind: categories.kind,
			systemKey: categories.systemKey,
			sortOrder: categories.sortOrder,
			transactionCount: sql<number>`coalesce(${counts.n}, 0)`,
			ruleCount: sql<number>`coalesce(${ruleCounts.n}, 0)`
		})
		.from(categories)
		.leftJoin(counts, eq(counts.categoryId, categories.id))
		.leftJoin(ruleCounts, eq(ruleCounts.categoryId, categories.id))
		.orderBy(asc(categories.sortOrder), asc(categories.name));

	const out: CategoryOption[] = [];
	const visit = (parentId: number | null, prefix: string) => {
		for (const r of rows.filter((x) => x.parentId === parentId)) {
			const label = prefix ? `${prefix} › ${r.name}` : r.name;
			out.push({
				id: r.id,
				parentId: r.parentId,
				name: r.name,
				label,
				kind: r.kind,
				systemKey: r.systemKey,
				transactionCount: r.transactionCount,
				ruleCount: r.ruleCount
			});
			visit(r.id, label);
		}
	};
	visit(null, '');
	return out;
}

export async function createCategory(
	db: Db,
	input: { name: string; parentId: number | null; kind?: CategoryKind }
): Promise<number> {
	let kind = input.kind ?? 'expense';
	if (input.parentId) {
		const [parent] = await db.select().from(categories).where(eq(categories.id, input.parentId));
		if (!parent) throw new Error('Parent category not found');
		kind = parent.kind; // children always share the parent's kind
	}
	const [row] = await db
		.insert(categories)
		.values({ name: input.name, parentId: input.parentId, kind, sortOrder: 500 })
		.returning({ id: categories.id });
	return row.id;
}

export async function renameCategory(db: Db, id: number, name: string): Promise<void> {
	await db.update(categories).set({ name }).where(eq(categories.id, id));
}

/** Deletes a category and its children. Their transactions become uncategorised again. */
export async function deleteCategory(db: Db, id: number): Promise<void> {
	const [cat] = await db.select().from(categories).where(eq(categories.id, id));
	if (cat?.systemKey) throw new Error('This built-in category cannot be deleted.');
	await db.delete(categories).where(eq(categories.id, id));
}
