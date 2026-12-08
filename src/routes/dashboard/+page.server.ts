import { db } from '$lib/server/db/client';
import { listAccounts } from '$lib/server/services/accounts';
import {
	lastTransactionDate,
	monthlyTotals,
	spendingByCategory
} from '$lib/server/services/dashboard';
import { listTransactions } from '$lib/server/services/transactions';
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

	const [monthly, byCategory, accounts, uncategorised] = await Promise.all([
		monthlyTotals(db(), from, to),
		spendingByCategory(db(), catFrom, catTo),
		listAccounts(db()),
		listTransactions(db(), { category: 'none', pageSize: 1 })
	]);

	const income = monthly.reduce((s, m) => s + m.incomeCents, 0);
	const spending = monthly.reduce((s, m) => s + m.expenseCents, 0);

	return {
		period: PERIODS[period] ? period : '12m',
		selectedMonth,
		range: { from, to, catFrom, catTo, last },
		monthly,
		byCategory,
		accounts: accounts.filter((a) => a.isOwn),
		totals: {
			incomeCents: income,
			spendingCents: spending,
			netCents: income + spending,
			savingsRate: income > 0 ? (income + spending) / income : null,
			avgSpendingCents: Math.round(spending / months)
		},
		uncategorised: uncategorised.total
	};
};
