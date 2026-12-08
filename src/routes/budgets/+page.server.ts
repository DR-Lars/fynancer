import { fail } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { transactions } from '$lib/server/db/schema';
import { budgetMonth, setBudget, type BudgetScope } from '$lib/server/services/budgets';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const [r] = await db()
		.select({ last: sql<string | null>`max(${transactions.bookingDate})::text` })
		.from(transactions);
	const last = r.last ?? new Date().toISOString().slice(0, 10);
	const param = url.searchParams.get('month');
	const month = param && /^\d{4}-\d{2}$/.test(param) ? param : last.slice(0, 7);
	const scope: BudgetScope = url.searchParams.get('scope') === 'main' ? 'main' : 'personal';
	// How far the month is, for the "on track" marker: the last imported day in that month.
	const day =
		month === last.slice(0, 7) ? Number(last.slice(8, 10)) : month < last.slice(0, 7) ? 31 : 0;
	const daysInMonth = new Date(
		Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
	).getUTCDate();
	return {
		...(await budgetMonth(db(), month, scope)),
		scope,
		monthProgress: Math.min(1, day / daysInMonth),
		lastDate: last
	};
};

export const actions: Actions = {
	set: async ({ request }) => {
		const form = await request.formData();
		const categoryId = Number(form.get('categoryId'));
		const raw = String(form.get('amount') ?? '').trim();
		const cents = raw ? Math.round(Number(raw.replace(/\./g, '').replace(',', '.')) * 100) : null;
		if (!Number.isInteger(categoryId) || (cents !== null && !Number.isFinite(cents))) {
			return fail(400, { error: 'Enter an amount like 250 or 250,50.' });
		}
		await setBudget(db(), categoryId, cents);
	}
};
