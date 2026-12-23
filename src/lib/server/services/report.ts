import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { reports, transactions } from '../db/schema';
import { monthlyTotals, spendingByCategory } from './dashboard';
import { budgetMonth } from './budgets';
import { accountEnvelopes, pensionYears } from './savings';
import { balanceSeries } from './balances';
import { listRecurring } from './recurring';
import { listPeople } from './shared';
import { listDocuments } from './documents';
import { listAlerts } from './alerts';

/** Everything in one monthly report. Amounts in cents; spending negative like elsewhere. */
export interface MonthlyReport {
	month: string;
	generatedAt: string;
	/** Newest imported transaction; the report is incomplete when it's before the month's end. */
	dataUntil: string | null;
	complete: boolean;
	totals: {
		incomeCents: number;
		expenseCents: number;
		netCents: number;
		savingsRate: number | null;
	};
	previous: { incomeCents: number; expenseCents: number };
	/** Average spending of the 3 months before. */
	averageExpenseCents: number;
	/** Spending per main category, with the month before. Positive = spent. */
	categories: { name: string; cents: number; previousCents: number }[];
	budgets: { name: string; budgetCents: number; spentCents: number }[];
	savings: {
		name: string;
		role: string;
		putAsideCents: number;
		targetCents: number | null;
		/** Paid directly from it (negative), a broken envelope rule for savings. */
		spentCents: number;
	}[];
	pension: {
		name: string;
		year: number;
		paidCents: number;
		capCents: number | null;
		reductionCents: number | null;
	}[];
	netWorth: {
		endCents: number | null;
		previousEndCents: number | null;
		portfolioEndCents: number | null;
		portfolioPreviousEndCents: number | null;
		estimated: boolean;
	};
	recurring: {
		new: { label: string; amountCents: number; interval: string }[];
		priceChanges: { label: string; fromCents: number; toCents: number; interval: string }[];
		stopped: { label: string; amountCents: number; interval: string }[];
	};
	shared: { name: string; balanceCents: number }[];
	documentsWaiting: number;
	alerts: {
		total: number;
		critical: number;
		warning: number;
		top: { title: string; severity: string; date: string }[];
	};
}

export const monthStart = (ym: string) => `${ym}-01`;
export function monthEnd(ym: string) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
}
export function addMonths(ym: string, n: number) {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + n);
	return d.toISOString().slice(0, 7);
}

/** Collects the figures for one month. */
export async function buildReport(db: Db, month: string): Promise<MonthlyReport> {
	const from = monthStart(month);
	const to = monthEnd(month);
	const prev = addMonths(month, -1);

	const [end] = await db
		.select({ d: sql<string | null>`max(${transactions.bookingDate})::text` })
		.from(transactions);
	const dataUntil = end?.d ?? null;

	const months = await monthlyTotals(db, monthStart(addMonths(month, -3)), to);
	const cur = months.at(-1)!;
	const before = months.slice(0, 3);
	const income = cur.incomeCents;
	const expense = cur.expenseCents;

	const [catNow, catPrev] = await Promise.all([
		spendingByCategory(db, from, to),
		spendingByCategory(db, monthStart(prev), monthEnd(prev))
	]);
	const names = new Set([...catNow, ...catPrev].map((c) => c.name));
	const categories = [...names]
		.map((name) => ({
			name,
			cents: catNow.find((c) => c.name === name)?.cents ?? 0,
			previousCents: catPrev.find((c) => c.name === name)?.cents ?? 0
		}))
		.sort((a, b) => b.cents - a.cents);

	const b = await budgetMonth(db, month);
	const budgets = b.lines
		.filter((l) => l.effectiveBudgetCents !== null)
		.map((l) => ({ name: l.name, budgetCents: l.effectiveBudgetCents!, spentCents: l.spentCents }));

	const env = await accountEnvelopes(db, month, 1);
	const savings = env
		.filter((e) => e.role === 'short_term' || e.role === 'long_term')
		.map((e) => ({
			name: e.name,
			role: e.role,
			putAsideCents: e.months[0]?.putAside ?? 0,
			targetCents: e.targetCents,
			spentCents: e.months[0]?.spent ?? 0
		}));

	const pension = (await pensionYears(db, Number(month.slice(0, 4)))).map((p) => ({
		name: p.name,
		year: p.year,
		paidCents: p.paidCents,
		capCents: p.capCents,
		reductionCents: p.expectedTaxReductionCents
	}));

	// Net worth at the end of this and the previous month (personal accounts).
	const series = (await balanceSeries(db, [monthEnd(prev), to])).filter(
		(s) => s.role !== 'business'
	);
	const sum = (i: number, only?: (s: (typeof series)[number]) => boolean) => {
		const vals = series.filter((s) => !only || only(s)).map((s) => s.values[i]);
		return vals.some((v) => v !== null) ? vals.reduce<number>((t, v) => t + (v ?? 0), 0) : null;
	};
	const isPortfolio = (s: (typeof series)[number]) => s.type === 'investment';

	const recurring = (await listRecurring(db)).filter(
		(r) => !r.isTransfer && r.accountRole !== 'business'
	);
	const inMonth = (d: string) => d >= from && d <= to;
	const label = (r: (typeof recurring)[number]) => r.label;

	const people = await listPeople(db);
	const waiting = await listDocuments(db, 'unlinked');
	const alerts = (await listAlerts(db, 'all')).filter(
		(a) => inMonth(a.date) && a.status !== 'dismissed'
	);

	return {
		month,
		generatedAt: new Date().toISOString(),
		dataUntil,
		complete: !!dataUntil && dataUntil >= to,
		totals: {
			incomeCents: income,
			expenseCents: expense,
			netCents: income + expense,
			savingsRate: income > 0 ? (income + expense) / income : null
		},
		previous: {
			incomeCents: before.at(-1)?.incomeCents ?? 0,
			expenseCents: before.at(-1)?.expenseCents ?? 0
		},
		averageExpenseCents: Math.round(before.reduce((s, m) => s + m.expenseCents, 0) / 3),
		categories,
		budgets,
		savings,
		pension,
		netWorth: {
			endCents: sum(1),
			previousEndCents: sum(0),
			portfolioEndCents: sum(1, isPortfolio),
			portfolioPreviousEndCents: sum(0, isPortfolio),
			estimated: series.some((s) => s.estimated[1])
		},
		recurring: {
			new: recurring
				.filter((r) => inMonth(r.firstDate) && r.status !== 'ended')
				.map((r) => ({ label: label(r), amountCents: r.lastAmountCents, interval: r.interval })),
			priceChanges: recurring
				.filter(
					(r) =>
						inMonth(r.lastDate) &&
						r.previousAmountCents !== null &&
						Math.abs(r.lastAmountCents - r.previousAmountCents) >=
							Math.max(100, Math.abs(r.previousAmountCents) * 0.03)
				)
				.map((r) => ({
					label: label(r),
					fromCents: r.previousAmountCents!,
					toCents: r.lastAmountCents,
					interval: r.interval
				})),
			stopped: recurring
				.filter((r) => r.status === 'ended' && inMonth(r.nextDate))
				.map((r) => ({ label: label(r), amountCents: r.lastAmountCents, interval: r.interval }))
		},
		shared: people
			.filter((p) => p.balanceCents !== 0)
			.map((p) => ({ name: p.name, balanceCents: p.balanceCents })),
		documentsWaiting: waiting.length,
		alerts: {
			total: alerts.length,
			critical: alerts.filter((a) => a.severity === 'critical').length,
			warning: alerts.filter((a) => a.severity === 'warning').length,
			top: alerts
				.sort((a, b) =>
					a.severity === b.severity
						? 0
						: a.severity === 'critical'
							? -1
							: b.severity === 'critical'
								? 1
								: a.severity === 'warning'
									? -1
									: 1
				)
				.slice(0, 5)
				.map((a) => ({ title: a.title, severity: a.severity, date: a.date }))
		}
	};
}

/** Makes (or remakes) the report of a month and stores it. */
export async function generateReport(db: Db, month: string, automatic = false) {
	const content = await buildReport(db, month);
	await db
		.insert(reports)
		.values({ month, content, automatic })
		.onConflictDoUpdate({
			target: reports.month,
			// The written summary belongs to the old figures.
			set: { content, generatedAt: new Date(), automatic, aiSummary: null, aiSummaryModel: null }
		});
	return content;
}

export async function listReports(db: Db) {
	return db
		.select({
			month: reports.month,
			generatedAt: reports.generatedAt,
			automatic: reports.automatic,
			emailedAt: reports.emailedAt,
			emailedTo: reports.emailedTo,
			emailError: reports.emailError,
			complete: sql<boolean>`(${reports.content}->>'complete')::boolean`
		})
		.from(reports)
		.orderBy(desc(reports.month));
}

export async function getReport(db: Db, month: string) {
	const [r] = await db.select().from(reports).where(eq(reports.month, month));
	return r ? { ...r, content: r.content as MonthlyReport } : null;
}

export async function markReportEmailed(
	db: Db,
	month: string,
	result: { to: string } | { error: string }
) {
	await db
		.update(reports)
		.set(
			'error' in result
				? { emailError: result.error }
				: { emailedAt: new Date(), emailedTo: result.to, emailError: null }
		)
		.where(eq(reports.month, month));
}

/** Months with transactions, newest first (to pick a month for a report by hand). */
export async function reportableMonths(db: Db): Promise<string[]> {
	const rows = await db.execute<{ m: string }>(
		sql`select distinct to_char(booking_date, 'YYYY-MM') as m from transactions order by 1 desc`
	);
	return rows.map((r) => r.m);
}
