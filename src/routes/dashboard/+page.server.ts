import { db } from '$lib/server/db/client';
import { listAccounts } from '$lib/server/services/accounts';
import {
	lastTransactionDate,
	monthlyTotals,
	spendingByCategory
} from '$lib/server/services/dashboard';
import { listTransactions } from '$lib/server/services/transactions';
import { currentBalances } from '$lib/server/services/balances';
import { forecast } from '$lib/server/services/forecast';
import { putAsideByRole } from '$lib/server/services/savings';
import { budgetMonth } from '$lib/server/services/budgets';
import { listAlerts } from '$lib/server/services/alerts';
import type { PageServerLoad } from './$types';

const PERIODS = { '3m': 3, '6m': 6, '12m': 12, '24m': 24 } as const;
type Period = keyof typeof PERIODS;

const monthEnd = (ym: string) => {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
};
const addMonths = (ym: string, n: number) => {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + n);
	return d.toISOString().slice(0, 7);
};

export const load: PageServerLoad = async ({ url }) => {
	const period = (url.searchParams.get('p') ?? '12m') as Period;
	const months = PERIODS[period] ?? 12;
	const monthParam = url.searchParams.get('month');
	const selectedMonth = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : null;

	// Anchor on the newest imported transaction: exports usually lag behind today.
	const last = (await lastTransactionDate(db())) ?? new Date().toISOString().slice(0, 10);
	const endMonth = last.slice(0, 7);
	const startMonth = addMonths(endMonth, -(months - 1));
	const from = `${startMonth}-01`;
	const to = monthEnd(endMonth);

	const catFrom = selectedMonth ? `${selectedMonth}-01` : from;
	const catTo = selectedMonth ? monthEnd(selectedMonth) : to;

	const [monthly, byCategory, accounts, uncategorised, current, outlook] = await Promise.all([
		monthlyTotals(db(), from, to),
		spendingByCategory(db(), catFrom, catTo),
		listAccounts(db()),
		listTransactions(db(), { category: 'none', pageSize: 1 }),
		currentBalances(db()),
		forecast(db(), 1)
	]);
	const putAside = await putAsideByRole(db(), from, to);
	const budget = await budgetMonth(db(), endMonth);
	const newAlerts = (await listAlerts(db(), 'open')).filter((a) => a.status === 'new');

	const income = monthly.reduce((s, m) => s + m.incomeCents, 0);
	const spending = monthly.reduce((s, m) => s + m.expenseCents, 0);

	return {
		period: PERIODS[period] ? period : '12m',
		selectedMonth,
		range: { from, to, catFrom, catTo, last },
		monthly,
		byCategory,
		accounts: accounts
			.filter((a) => a.isOwn && a.role !== 'business')
			.map((a) => ({
				...a,
				balanceCents: current.get(a.id)?.cents ?? null,
				balanceDate: current.get(a.id)?.date ?? null
			})),
		outlook: outlook
			? {
					endOfMonth: outlook.monthEnds[0],
					lowest: outlook.lowest,
					upcoming: outlook.items.slice(0, 5)
				}
			: null,
		totals: {
			incomeCents: income,
			spendingCents: spending,
			netCents: income + spending,
			savingsRate: income > 0 ? (income + spending) / income : null,
			avgSpendingCents: Math.round(spending / months),
			putAsideShortCents: putAside.shortTerm,
			putAsideLongCents: putAside.longTerm,
			putAsideRate: income > 0 ? (putAside.shortTerm + putAside.longTerm) / income : null
		},
		uncategorised: uncategorised.total,
		alerts: { count: newAlerts.length, top: newAlerts.slice(0, 3) },
		hasRoles: accounts.some((a) => a.role !== 'other'),
		budget: {
			month: endMonth,
			totalBudgetCents: budget.totalBudgetCents,
			spentCents: budget.totalSpentInBudgetedCents,
			lines: budget.lines
				.filter((l) => l.effectiveBudgetCents !== null)
				.map((l) => ({
					name: l.name,
					budgetCents: l.effectiveBudgetCents!,
					spentCents: l.spentCents
				}))
				.sort((a, b) => b.spentCents / b.budgetCents - a.spentCents / a.budgetCents)
		}
	};
};
