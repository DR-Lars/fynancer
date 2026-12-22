import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	categories,
	taxTags,
	transactionCategories,
	transactions,
	transactionTaxTags,
	transfers,
	transactionsRaw
} from '../db/schema';

export interface TransactionFilter {
	accountId?: number;
	from?: string;
	to?: string;
	search?: string;
	/** A category id (includes its children), or "none" for uncategorised. */
	category?: number | 'none';
	/** Only income (in) or spending (out). */
	direction?: 'in' | 'out';
	/** A tax tag id. */
	taxTagId?: number;
	page?: number;
	pageSize?: number;
}

/**
 * Fully qualified "transactions"."id" for correlated subqueries. Drizzle leaves column names
 * unqualified in single-table queries, and inside a subquery an unqualified "id" would bind
 * to the subquery's own table.
 */
export const TX_ID = sql.raw('"transactions"."id"');

/** The transaction is on a personal account (not a business one, see account roles). */
export const onPersonalAccount = sql`not exists (
	select 1 from accounts a where a.id = "transactions"."account_id" and a.role = 'business'
)`;

/** The transaction has a transfer-kind category (money between own accounts). */
export const isTransferSql = sql`exists (
	select 1 from transaction_categories tc join categories c on c.id = tc.category_id
	where tc.transaction_id = "transactions"."id" and c.kind = 'transfer'
)`;

/** A booked transaction that is not a transfer between own accounts counts in totals. */
export const countsInTotals = sql`(
	${transactions.status} = 'booked'
	and not exists (
		select 1 from ${transactionCategories} tc join ${categories} c on c.id = tc.category_id
		where tc.transaction_id = ${TX_ID} and c.kind = 'transfer'
	)
)`;

/** Counts in personal totals: as above, and not on a business account. */
export const countsPersonal = sql`(${countsInTotals} and ${onPersonalAccount})`;

/**
 * Others' part of a transaction (3.3): what people owe you for it (or you owe them, for a
 * refund that is partly theirs), minus a repayment it settles.
 */
export const othersPart = sql`(
	coalesce((select sum(sc.amount_cents) from shared_costs sc where sc.transaction_id = ${TX_ID}), 0)
	- coalesce((select sum(st.amount_cents) from settlements st where st.transaction_id = ${TX_ID}), 0)
)`;

/**
 * Your own part of a transaction, used in all totals: a shared €100 dinner of which Tom
 * owes €50 is −€50; Tom's €50 repayment is 0.
 */
export const myAmount = sql`(${transactions.amountCents} + ${othersPart})`;

/** A category part (split) scaled to your own part of the transaction. */
export const myPart = (partCents: SQL) =>
	sql`round(${partCents}::numeric * ${myAmount} / nullif(${transactions.amountCents}, 0))`;

/**
 * Shared costs without a bank transaction (someone else paid, or cash): what you owe counts
 * as your spending (negative), what they owe for your cash payment lowers it (positive).
 * Columns: date, amount, category_id.
 */
export const offBankShares = sql`(
	select sc.date, sc.amount_cents as amount, sc.category_id from shared_costs sc
	where sc.transaction_id is null
)`;

function conditions(f: TransactionFilter): SQL | undefined {
	const parts: (SQL | undefined)[] = [];
	if (f.accountId) parts.push(eq(transactions.accountId, f.accountId));
	if (f.from) parts.push(gte(transactions.bookingDate, f.from));
	if (f.to) parts.push(lte(transactions.bookingDate, f.to));
	if (f.direction === 'in') parts.push(sql`${transactions.amountCents} > 0`);
	if (f.direction === 'out') parts.push(sql`${transactions.amountCents} < 0`);
	if (f.category === 'none') {
		parts.push(
			sql`${transactions.status} = 'booked' and not exists (select 1 from ${transactionCategories} tc where tc.transaction_id = ${TX_ID})`
		);
	} else if (typeof f.category === 'number') {
		parts.push(sql`exists (
			select 1 from ${transactionCategories} tc join ${categories} c on c.id = tc.category_id
			where tc.transaction_id = ${TX_ID} and (c.id = ${f.category} or c.parent_id = ${f.category})
		)`);
	}
	if (f.taxTagId) {
		parts.push(sql`exists (
			select 1 from ${transactionTaxTags} x
			where x.transaction_id = ${TX_ID} and x.tax_tag_id = ${f.taxTagId} and not x.excluded
		)`);
	}
	if (f.search?.trim()) {
		const q = `%${f.search.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		parts.push(
			or(
				ilike(transactions.description, q),
				ilike(transactions.counterpartyName, q),
				ilike(transactions.counterpartyIban, q),
				ilike(transactions.transactionType, q)
			)
		);
	}
	return parts.length ? and(...parts) : undefined;
}

/** Category label(s) per transaction: "Food › Groceries", or several for a split. */
const categoryInfo = sql<
	{ id: number; label: string; source: string; amountCents: number; kind: string }[] | null
>`(
	select json_agg(json_build_object(
		'id', c.id,
		'label', coalesce(p.name || ' › ', '') || c.name,
		'source', tc.source,
		'amountCents', tc.amount_cents,
		'kind', c.kind
	) order by tc.id)
	from ${transactionCategories} tc
	join ${categories} c on c.id = tc.category_id
	left join ${categories} p on p.id = c.parent_id
	where tc.transaction_id = ${TX_ID}
)`;

/** Tax tag names per transaction (3.2). */
const taxTagInfo = sql<{ id: number; name: string }[] | null>`(
	select json_agg(json_build_object('id', g.id, 'name', g.name) order by g.sort_order, g.name)
	from ${transactionTaxTags} x join ${taxTags} g on g.id = x.tax_tag_id
	where x.transaction_id = ${TX_ID} and not x.excluded
)`;

export async function listTransactions(db: Db, f: TransactionFilter) {
	const pageSize = Math.min(f.pageSize ?? 100, 500);
	const page = Math.max(f.page ?? 1, 1);
	const where = conditions(f);

	const rows = await db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			accountName: accounts.name,
			bookingDate: transactions.bookingDate,
			valueDate: transactions.valueDate,
			amountCents: transactions.amountCents,
			currency: transactions.currency,
			counterpartyName: transactions.counterpartyName,
			counterpartyIban: transactions.counterpartyIban,
			description: transactions.description,
			structuredReference: transactions.structuredReference,
			transactionType: transactions.transactionType,
			status: transactions.status,
			statusReason: transactions.statusReason,
			balanceAfterCents: transactions.balanceAfterCents,
			myAmountCents: sql<number>`${myAmount}`.mapWith(Number),
			categories: categoryInfo,
			taxTags: taxTagInfo,
			documents: sql<number>`(select count(*) from attachments a where a.transaction_id = ${TX_ID})::int`
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.where(where)
		.orderBy(desc(transactions.bookingDate), desc(transactions.id))
		.limit(pageSize)
		.offset((page - 1) * pageSize);

	// Totals skip refused payments and transfers between own accounts. Without an account
	// filter they also skip business accounts (those are looked at on their own).
	const counts = f.accountId ? countsInTotals : countsPersonal;
	const [totals] = await db
		.select({
			count: sql<number>`count(*)::int`,
			incomeCents:
				sql<number>`coalesce(sum(${myAmount}) filter (where ${myAmount} > 0 and ${counts}), 0)::bigint`.mapWith(
					Number
				),
			expenseCents:
				sql<number>`coalesce(sum(${myAmount}) filter (where ${myAmount} < 0 and ${counts}), 0)::bigint`.mapWith(
					Number
				),
			uncategorised: sql<number>`count(*) filter (where ${transactions.status} = 'booked' and not exists (select 1 from ${transactionCategories} tc where tc.transaction_id = ${TX_ID}))::int`
		})
		.from(transactions)
		.where(where);

	return {
		rows: rows.map((r) => ({ ...r, categories: r.categories ?? [], taxTags: r.taxTags ?? [] })),
		page,
		pageSize,
		total: totals.count,
		pages: Math.max(1, Math.ceil(totals.count / pageSize)),
		incomeCents: totals.incomeCents,
		expenseCents: totals.expenseCents,
		uncategorised: totals.uncategorised
	};
}

/** Everything about one transaction, for the detail page. */
export async function getTransaction(db: Db, id: number) {
	const [row] = await db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			accountName: accounts.name,
			bookingDate: transactions.bookingDate,
			valueDate: transactions.valueDate,
			amountCents: transactions.amountCents,
			currency: transactions.currency,
			counterpartyName: transactions.counterpartyName,
			counterpartyIban: transactions.counterpartyIban,
			counterpartyBic: transactions.counterpartyBic,
			description: transactions.description,
			structuredReference: transactions.structuredReference,
			transactionType: transactions.transactionType,
			bankReference: transactions.bankReference,
			status: transactions.status,
			statusReason: transactions.statusReason,
			balanceAfterCents: transactions.balanceAfterCents,
			myAmountCents: sql<number>`${myAmount}`.mapWith(Number),
			raw: transactionsRaw.data,
			categories: categoryInfo
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.leftJoin(transactionsRaw, eq(transactionsRaw.id, transactions.rawId))
		.where(eq(transactions.id, id));
	if (!row) return null;

	const [transfer] = await db
		.select({ id: transfers.id, status: transfers.status, reason: transfers.reason })
		.from(transfers)
		.where(or(eq(transfers.outTransactionId, id), eq(transfers.inTransactionId, id)));

	return { ...row, categories: row.categories ?? [], transfer: transfer ?? null };
}
