import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db';
import { transactionCategories, transactions } from '../db/schema';
import { applyRules } from './rules';
import { detectTransfers } from './transfers';
import { refreshRecurring } from './recurring';
import { applySimilarity, clearSimilarity } from './learning';
import { refreshAlerts } from './alerts';
import { applyTaxRules } from './taxTags';

/**
 * Recomputes everything derived automatically: transfers first (they take precedence),
 * then rules for whatever is left (categories, then tax tags), then what can be learned from your own corrections
 * (similarity), then recurring series (which use the categories), and last the alerts
 * (which use all of the above).
 * Manual choices are never touched.
 * Call after an import, after changing accounts, rules or transfers.
 */
export async function refreshDerived(db: Db) {
	const transfers = await detectTransfers(db);
	await clearSimilarity(db);
	const categorised = await applyRules(db);
	const taxTagged = await applyTaxRules(db);
	const learned = await applySimilarity(db);
	const recurring = await refreshRecurring(db);
	const alerts = await refreshAlerts(db);
	return { ...transfers, categorised, taxTagged, learned, recurring, alerts };
}

/**
 * Sets the category of one or more transactions by hand (source "manual").
 * categoryId null = back to automatic (rules and transfer detection decide again).
 */
export async function setCategory(db: Db, transactionIds: number[], categoryId: number | null) {
	if (!transactionIds.length) return;
	await db.transaction(async (tx) => {
		await tx
			.delete(transactionCategories)
			.where(inArray(transactionCategories.transactionId, transactionIds));
		if (categoryId === null) return;
		const rows = await tx
			.select({ id: transactions.id, amountCents: transactions.amountCents })
			.from(transactions)
			.where(inArray(transactions.id, transactionIds));
		await tx.insert(transactionCategories).values(
			rows.map((r) => ({
				transactionId: r.id,
				categoryId,
				amountCents: r.amountCents,
				source: 'manual' as const
			}))
		);
	});
	await refreshDerived(db);
}

export class SplitError extends Error {}

/** Splits one transaction over several categories. The parts must add up to the amount. */
export async function setSplit(
	db: Db,
	transactionId: number,
	parts: { categoryId: number; amountCents: number }[]
) {
	const [t] = await db.select().from(transactions).where(eq(transactions.id, transactionId));
	if (!t) throw new SplitError('Transaction not found.');
	if (parts.length < 2) throw new SplitError('A split needs at least two parts.');
	const total = parts.reduce((s, p) => s + p.amountCents, 0);
	if (total !== t.amountCents) {
		throw new SplitError(
			`The parts add up to ${(total / 100).toFixed(2)}, not ${(t.amountCents / 100).toFixed(2)}.`
		);
	}
	if (
		parts.some((p) => p.amountCents === 0 || Math.sign(p.amountCents) !== Math.sign(t.amountCents))
	) {
		throw new SplitError('Every part must have the same sign as the transaction and not be zero.');
	}
	await db.transaction(async (tx) => {
		await tx
			.delete(transactionCategories)
			.where(eq(transactionCategories.transactionId, transactionId));
		await tx.insert(transactionCategories).values(
			parts.map((p) => ({
				transactionId,
				categoryId: p.categoryId,
				amountCents: p.amountCents,
				source: 'manual' as const
			}))
		);
	});
	await refreshDerived(db);
}
