import { and, asc, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	categories,
	rules,
	taxTags,
	transactionCategories,
	transactions,
	type RuleConditions
} from '../db/schema';

export type Rule = typeof rules.$inferSelect;

/** The fields a rule can look at. */
export interface RuleSubject {
	accountId: number;
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	description: string | null;
	transactionType: string | null;
	structuredReference: string | null;
}

/** True when every condition that is set matches. A rule with no conditions never matches. */
export function ruleMatches(c: RuleConditions, t: RuleSubject): boolean {
	let any = false;
	if (c.accountId !== undefined) {
		any = true;
		if (t.accountId !== c.accountId) return false;
	}
	if (c.direction) {
		any = true;
		if (c.direction === 'in' ? t.amountCents <= 0 : t.amountCents >= 0) return false;
	}
	if (c.counterpartyIban) {
		any = true;
		if ((t.counterpartyIban ?? '') !== c.counterpartyIban.replace(/\s+/g, '').toUpperCase())
			return false;
	}
	if (c.textContains?.trim()) {
		any = true;
		const needle = c.textContains.trim().toLowerCase();
		const hay = `${t.description ?? ''} ${t.counterpartyName ?? ''}`.toLowerCase();
		if (!hay.includes(needle)) return false;
	}
	if (c.transactionType) {
		any = true;
		if ((t.transactionType ?? '').toLowerCase() !== c.transactionType.toLowerCase()) return false;
	}
	if (c.structuredReference) {
		any = true;
		if ((t.structuredReference ?? '') !== c.structuredReference.replace(/\D/g, '')) return false;
	}
	const abs = Math.abs(t.amountCents);
	if (c.minAmountCents !== undefined) {
		any = true;
		if (abs < c.minAmountCents) return false;
	}
	if (c.maxAmountCents !== undefined) {
		any = true;
		if (abs > c.maxAmountCents) return false;
	}
	return any;
}

/** Rules in the order they are tried: priority, then oldest first. */
export async function listRules(db: Db) {
	return db
		.select({
			id: rules.id,
			name: rules.name,
			priority: rules.priority,
			enabled: rules.enabled,
			conditions: rules.conditions,
			categoryId: rules.categoryId,
			categoryName: categories.name,
			taxTagId: rules.taxTagId,
			taxTagName: taxTags.name
		})
		.from(rules)
		.leftJoin(categories, eq(categories.id, rules.categoryId))
		.leftJoin(taxTags, eq(taxTags.id, rules.taxTagId))
		.orderBy(asc(rules.priority), asc(rules.id));
}

export interface RuleInput {
	name: string;
	priority: number;
	enabled: boolean;
	conditions: RuleConditions;
	categoryId: number | null;
	taxTagId?: number | null;
}

export async function saveRule(db: Db, id: number | null, input: RuleInput): Promise<number> {
	if (id) {
		await db.update(rules).set(input).where(eq(rules.id, id));
		return id;
	}
	const [row] = await db.insert(rules).values(input).returning({ id: rules.id });
	return row.id;
}

export async function deleteRule(db: Db, id: number): Promise<void> {
	// Categories this rule set are removed too, so the transactions get re-evaluated.
	// Tax tags it set go with the rule (cascade).
	await db.transaction(async (tx) => {
		await tx.delete(transactionCategories).where(eq(transactionCategories.ruleId, id));
		await tx.delete(rules).where(eq(rules.id, id));
	});
}

const subjectColumns = {
	id: transactions.id,
	accountId: transactions.accountId,
	amountCents: transactions.amountCents,
	counterpartyIban: transactions.counterpartyIban,
	counterpartyName: transactions.counterpartyName,
	description: transactions.description,
	transactionType: transactions.transactionType,
	structuredReference: transactions.structuredReference
};

/** How many booked transactions a set of conditions would match (for the rule editor). */
export async function previewRule(db: Db, conditions: RuleConditions, limit = 10) {
	const all = await db
		.select({ ...subjectColumns, bookingDate: transactions.bookingDate })
		.from(transactions)
		.where(eq(transactions.status, 'booked'));
	const matches = all.filter((t) => ruleMatches(conditions, t));
	matches.sort((a, b) => (a.bookingDate < b.bookingDate ? 1 : -1));
	return { count: matches.length, sample: matches.slice(0, limit) };
}

/**
 * Applies all enabled rules. Only touches transactions that have no category, or whose
 * category was set by a rule. Manual and transfer assignments are never changed.
 * Returns the number of transactions whose category changed.
 */
export async function applyRules(db: Db): Promise<number> {
	// Only rules that set a category; rules that only set a tax tag are applied in taxTags.ts.
	const ruleList = (
		await db.select().from(rules).orderBy(asc(rules.priority), asc(rules.id))
	).filter((r): r is typeof r & { categoryId: number } => r.enabled && r.categoryId !== null);

	return db.transaction(async (tx) => {
		// Candidates: booked, and no assignment other than from a rule.
		const candidates = await tx
			.select(subjectColumns)
			.from(transactions)
			.where(
				and(
					eq(transactions.status, 'booked'),
					notExists(
						tx
							.select({ one: sql`1` })
							.from(transactionCategories)
							.where(
								and(
									eq(transactionCategories.transactionId, transactions.id),
									sql`${transactionCategories.source} <> 'rule'`
								)
							)
					)
				)
			);
		if (!candidates.length) return 0;

		const current = await tx
			.select({
				transactionId: transactionCategories.transactionId,
				categoryId: transactionCategories.categoryId,
				ruleId: transactionCategories.ruleId
			})
			.from(transactionCategories)
			.where(eq(transactionCategories.source, 'rule'));
		const currentBy = new Map(current.map((c) => [c.transactionId, c]));

		const toDelete: number[] = [];
		const toInsert: (typeof transactionCategories.$inferInsert)[] = [];
		for (const t of candidates) {
			const rule = ruleList.find((r) => ruleMatches(r.conditions, t));
			const now = currentBy.get(t.id);
			if (now && rule && now.ruleId === rule.id && now.categoryId === rule.categoryId) continue;
			if (!now && !rule) continue;
			if (now) toDelete.push(t.id);
			if (rule) {
				toInsert.push({
					transactionId: t.id,
					categoryId: rule.categoryId,
					amountCents: t.amountCents,
					source: 'rule',
					ruleId: rule.id,
					confidence: 1
				});
			}
		}

		for (let i = 0; i < toDelete.length; i += 1000) {
			await tx
				.delete(transactionCategories)
				.where(
					and(
						inArray(transactionCategories.transactionId, toDelete.slice(i, i + 1000)),
						eq(transactionCategories.source, 'rule')
					)
				);
		}
		for (let i = 0; i < toInsert.length; i += 500) {
			await tx.insert(transactionCategories).values(toInsert.slice(i, i + 500));
		}
		return new Set([...toDelete, ...toInsert.map((x) => x.transactionId)]).size;
	});
}

export type { RuleConditions };
