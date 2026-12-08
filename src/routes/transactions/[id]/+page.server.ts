import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { listCategories } from '$lib/server/services/categories';
import { setCategory, setSplit, SplitError } from '$lib/server/services/categorize';
import { getTransaction } from '$lib/server/services/transactions';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const t = await getTransaction(db(), Number(params.id));
	if (!t) error(404, 'Transaction not found');
	return { t, categories: await listCategories(db()) };
};

function euroToCents(v: FormDataEntryValue): number {
	return Math.round(Number(String(v).trim().replace(',', '.')) * 100);
}

export const actions: Actions = {
	category: async ({ request, params }) => {
		const v = String((await request.formData()).get('categoryId') ?? '');
		await setCategory(db(), [Number(params.id)], v === 'auto' ? null : Number(v));
	},
	split: async ({ request, params }) => {
		const form = await request.formData();
		const t = await getTransaction(db(), Number(params.id));
		if (!t) error(404, 'Transaction not found');
		const sign = Math.sign(t.amountCents);
		const cats = form.getAll('splitCategory').map(Number);
		const amounts = form.getAll('splitAmount');
		const parts = cats
			.map((categoryId, i) => ({
				categoryId,
				amountCents: sign * Math.abs(euroToCents(amounts[i] ?? ''))
			}))
			.filter((p) => p.categoryId && Number.isFinite(p.amountCents) && p.amountCents !== 0);
		try {
			await setSplit(db(), t.id, parts);
		} catch (e) {
			if (e instanceof SplitError) return fail(400, { error: e.message });
			throw e;
		}
	}
};
