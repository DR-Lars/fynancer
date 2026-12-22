import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, rules, taxTags, transactions, transactionTaxTags } from '../db/schema';
import { ruleMatches, type RuleSubject } from './rules';
import { pensionYears } from './savings';
import { summariseTag, type TaggedRow } from './taxSummary';

export type TaxTag = typeof taxTags.$inferSelect;

/** Qualified id for correlated subqueries (Drizzle leaves "id" unqualified in single-table selects). */
const TAG_ID = sql.raw('"tax_tags"."id"');

/**
 * Built-in tags with the values for income year 2026 (tax return 2027). Only inserted when
 * missing: once there, your edits are kept. Checked 22 Dec 2026 against FOD Financiën,
 * Wikifin and Test-Aankoop.
 */
export const DEFAULT_TAX_TAGS: (Omit<typeof taxTags.$inferInsert, 'id' | 'createdAt'> & {
	systemKey: string;
})[] = [
	{
		systemKey: 'gifts',
		name: 'Gifts to recognised institutions',
		description:
			'30 % since 2025 (was 45 %). Only institutions you gave at least €40 in the year, with a tax certificate. In total at most 10 % of your net income. The institution reports it; check the pre-filled amount.',
		ratePct: 30,
		minPerCounterpartyCents: 4000,
		yearlyCapCents: null,
		taxCode: '1394',
		sortOrder: 10
	},
	{
		systemKey: 'childcare',
		name: 'Childcare',
		description:
			'45 % of what you paid, for children under 14, at most €17,30 per day per child (2026). Use the amount on the certificate from the childcare.',
		ratePct: 45,
		minPerCounterpartyCents: null,
		yearlyCapCents: null,
		taxCode: '1384',
		sortOrder: 20
	},
	{
		systemKey: 'service_vouchers',
		name: 'Service vouchers',
		description:
			'No tax reduction any more in Flanders (since 2025) and Brussels (since 2026). In Wallonia: €0,90 per voucher for the first 150 (number of vouchers, code 3366).',
		ratePct: null,
		minPerCounterpartyCents: null,
		yearlyCapCents: null,
		taxCode: null,
		sortOrder: 30
	}
];

export async function ensureDefaultTaxTags(db: Db): Promise<void> {
	await db.insert(taxTags).values(DEFAULT_TAX_TAGS).onConflictDoNothing({
		target: taxTags.systemKey
	});
}

export async function listTaxTags(db: Db) {
	return db
		.select({
			id: taxTags.id,
			systemKey: taxTags.systemKey,
			name: taxTags.name,
			description: taxTags.description,
			ratePct: taxTags.ratePct,
			minPerCounterpartyCents: taxTags.minPerCounterpartyCents,
			yearlyCapCents: taxTags.yearlyCapCents,
			taxCode: taxTags.taxCode,
			sortOrder: taxTags.sortOrder,
			transactions: sql<number>`(select count(*) from ${transactionTaxTags} x where x.tax_tag_id = ${TAG_ID} and not x.excluded)::int`,
			rules: sql<number>`(select count(*) from ${rules} r where r.tax_tag_id = ${TAG_ID})::int`
		})
		.from(taxTags)
		.orderBy(asc(taxTags.sortOrder), asc(taxTags.name));
}

export interface TaxTagInput {
	name: string;
	description: string | null;
	ratePct: number | null;
	minPerCounterpartyCents: number | null;
	yearlyCapCents: number | null;
	taxCode: string | null;
}

export async function saveTaxTag(db: Db, id: number | null, input: TaxTagInput): Promise<number> {
	if (id) {
		await db.update(taxTags).set(input).where(eq(taxTags.id, id));
		return id;
	}
	const [row] = await db.insert(taxTags).values(input).returning({ id: taxTags.id });
	return row.id;
}

export class TaxTagError extends Error {}

/** Deletes one of your own tags (built-in ones stay; edit them instead). */
export async function deleteTaxTag(db: Db, id: number): Promise<void> {
	const [tag] = await db.select().from(taxTags).where(eq(taxTags.id, id));
	if (!tag) return;
	if (tag.systemKey) throw new TaxTagError('Built-in tags can be edited, not deleted.');
	await db.delete(taxTags).where(eq(taxTags.id, id));
}

/** Tags on one transaction (excluded ones too, so the page can offer to undo). */
export async function taxTagsFor(db: Db, transactionId: number) {
	return db
		.select({
			taxTagId: transactionTaxTags.taxTagId,
			name: taxTags.name,
			amountCents: transactionTaxTags.amountCents,
			source: transactionTaxTags.source,
			excluded: transactionTaxTags.excluded,
			ruleName: rules.name
		})
		.from(transactionTaxTags)
		.innerJoin(taxTags, eq(taxTags.id, transactionTaxTags.taxTagId))
		.leftJoin(rules, eq(rules.id, transactionTaxTags.ruleId))
		.where(eq(transactionTaxTags.transactionId, transactionId))
		.orderBy(asc(taxTags.sortOrder), asc(taxTags.name));
}

/**
 * Tags transactions by hand. Without an amount the whole transaction counts (a payment
 * positive, a refund negative). Overrides what a rule set.
 */
export async function setTaxTag(
	db: Db,
	transactionIds: number[],
	taxTagId: number,
	amountCents?: number
): Promise<void> {
	if (!transactionIds.length) return;
	const txs = await db
		.select({ id: transactions.id, amountCents: transactions.amountCents })
		.from(transactions)
		.where(inArray(transactions.id, transactionIds));
	for (const t of txs) {
		const values = {
			amountCents: amountCents ?? -t.amountCents,
			source: 'manual' as const,
			ruleId: null,
			excluded: false
		};
		await db
			.insert(transactionTaxTags)
			.values({ transactionId: t.id, taxTagId, ...values })
			.onConflictDoUpdate({
				target: [transactionTaxTags.transactionId, transactionTaxTags.taxTagId],
				set: values
			});
	}
}

/** Removes a tag; it stays removed even when a rule matches. */
export async function excludeTaxTag(db: Db, transactionId: number, taxTagId: number) {
	const values = { amountCents: 0, source: 'manual' as const, ruleId: null, excluded: true };
	await db
		.insert(transactionTaxTags)
		.values({ transactionId, taxTagId, ...values })
		.onConflictDoUpdate({
			target: [transactionTaxTags.transactionId, transactionTaxTags.taxTagId],
			set: values
		});
}

/** Forgets what you set by hand for this tag, so rules decide again. */
export async function resetTaxTag(db: Db, transactionId: number, taxTagId: number) {
	await db
		.delete(transactionTaxTags)
		.where(
			and(
				eq(transactionTaxTags.transactionId, transactionId),
				eq(transactionTaxTags.taxTagId, taxTagId)
			)
		);
	await applyTaxRules(db);
}

/**
 * Applies the enabled rules that set a tax tag. Per tag the first matching rule (by
 * priority) counts. Manual rows are never touched. Returns how many rows changed.
 */
export async function applyTaxRules(db: Db): Promise<number> {
	const ruleList = (
		await db
			.select()
			.from(rules)
			.where(isNotNull(rules.taxTagId))
			.orderBy(asc(rules.priority), asc(rules.id))
	).filter((r) => r.enabled);

	return db.transaction(async (tx) => {
		const existing = await tx
			.select({
				transactionId: transactionTaxTags.transactionId,
				taxTagId: transactionTaxTags.taxTagId,
				source: transactionTaxTags.source,
				ruleId: transactionTaxTags.ruleId,
				amountCents: transactionTaxTags.amountCents
			})
			.from(transactionTaxTags);
		const key = (t: number, g: number) => `${t}:${g}`;
		const manual = new Set(
			existing.filter((e) => e.source !== 'rule').map((e) => key(e.transactionId, e.taxTagId))
		);
		const byRule = new Map(
			existing.filter((e) => e.source === 'rule').map((e) => [key(e.transactionId, e.taxTagId), e])
		);

		const wanted = new Map<
			string,
			{ transactionId: number; taxTagId: number; ruleId: number; amountCents: number }
		>();
		if (ruleList.length) {
			const candidates: (RuleSubject & { id: number })[] = await tx
				.select({
					id: transactions.id,
					accountId: transactions.accountId,
					amountCents: transactions.amountCents,
					counterpartyIban: transactions.counterpartyIban,
					counterpartyName: transactions.counterpartyName,
					description: transactions.description,
					transactionType: transactions.transactionType,
					structuredReference: transactions.structuredReference
				})
				.from(transactions)
				.where(eq(transactions.status, 'booked'));
			for (const t of candidates) {
				for (const r of ruleList) {
					const k = key(t.id, r.taxTagId!);
					if (manual.has(k) || wanted.has(k)) continue;
					if (ruleMatches(r.conditions, t)) {
						wanted.set(k, {
							transactionId: t.id,
							taxTagId: r.taxTagId!,
							ruleId: r.id,
							amountCents: -t.amountCents
						});
					}
				}
			}
		}

		let changed = 0;
		const stale = [...byRule.entries()].filter(([k, e]) => {
			const w = wanted.get(k);
			return !w || w.ruleId !== e.ruleId || w.amountCents !== e.amountCents;
		});
		for (const [, e] of stale) {
			await tx
				.delete(transactionTaxTags)
				.where(
					and(
						eq(transactionTaxTags.transactionId, e.transactionId),
						eq(transactionTaxTags.taxTagId, e.taxTagId),
						eq(transactionTaxTags.source, 'rule')
					)
				);
			changed++;
		}
		const staleKeys = new Set(stale.map(([k]) => k));
		const inserts = [...wanted.entries()]
			.filter(([k]) => !byRule.has(k) || staleKeys.has(k))
			.map(([, w]) => ({ ...w, source: 'rule' as const }));
		for (let i = 0; i < inserts.length; i += 500) {
			await tx.insert(transactionTaxTags).values(inserts.slice(i, i + 500));
		}
		return changed + inserts.length;
	});
}

/** Years that have tagged transactions or pension savings, newest first. */
export async function taxYears(db: Db): Promise<number[]> {
	const rows = await db.execute<{ y: number }>(sql`
		select distinct extract(year from t.booking_date)::int as y
		from ${transactions} t
		where exists (select 1 from ${transactionTaxTags} x where x.transaction_id = t.id and not x.excluded)
		union
		select extract(year from max(booking_date))::int from ${transactions}
	`);
	return [...rows]
		.map((r) => Number(r.y))
		.filter((y) => y > 0)
		.sort((a, b) => b - a);
}

/** Everything for the tax return of one income year. */
export async function taxYear(db: Db, year: number) {
	const tags = await listTaxTags(db);
	const rows = await db
		.select({
			taxTagId: transactionTaxTags.taxTagId,
			transactionId: transactions.id,
			bookingDate: transactions.bookingDate,
			amountCents: transactionTaxTags.amountCents,
			counterpartyIban: transactions.counterpartyIban,
			counterpartyName: transactions.counterpartyName,
			description: transactions.description,
			accountName: accounts.name,
			source: transactionTaxTags.source
		})
		.from(transactionTaxTags)
		.innerJoin(transactions, eq(transactions.id, transactionTaxTags.transactionId))
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.where(
			and(
				eq(transactionTaxTags.excluded, false),
				eq(transactions.status, 'booked'),
				sql`extract(year from ${transactions.bookingDate}) = ${year}`
			)
		);
	const perTag = new Map<number, TaggedRow[]>();
	for (const { taxTagId, ...r } of rows) perTag.set(taxTagId, [...(perTag.get(taxTagId) ?? []), r]);

	return {
		year,
		tags: tags.map((t) => ({ ...t, summary: summariseTag(t, perTag.get(t.id) ?? []) })),
		pension: await pensionYears(db, year)
	};
}
