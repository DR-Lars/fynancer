import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { setCategory } from '$lib/server/services/categorize';
import { listTransactions } from '$lib/server/services/transactions';
import { listTaxTags, setTaxTag } from '$lib/server/services/taxTags';
import type { Actions, PageServerLoad } from './$types';

const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export const load: PageServerLoad = async ({ url }) => {
	const q = url.searchParams;
	const category = q.get('category');
	const direction = q.get('direction');
	const filter = {
		accountId: Number(q.get('account')) || undefined,
		from: isoDate(q.get('from')),
		to: isoDate(q.get('to')),
		search: q.get('q') ?? undefined,
		category: category === 'none' ? ('none' as const) : Number(category) || undefined,
		direction: direction === 'in' || direction === 'out' ? (direction as 'in' | 'out') : undefined,
		taxTagId: Number(q.get('tax')) || undefined,
		page: Number(q.get('page')) || 1
	};
	const [result, accounts, categories, taxTags] = await Promise.all([
		listTransactions(db(), filter),
		listAccounts(db()),
		listCategories(db()),
		listTaxTags(db())
	]);
	return {
		...result,
		accounts,
		categories,
		taxTags: taxTags.map((t) => ({ id: t.id, name: t.name })),
		filter
	};
};

/** "" = automatic, otherwise a category id. */
function readCategory(form: FormData): number | null | undefined {
	const v = String(form.get('categoryId') ?? '');
	if (v === 'auto') return null;
	const n = Number(v);
	return Number.isInteger(n) && n > 0 ? n : undefined;
}

export const actions: Actions = {
	categorise: async ({ request }) => {
		const form = await request.formData();
		const ids = form.getAll('ids').map(Number).filter(Number.isInteger);
		const categoryId = readCategory(form);
		if (!ids.length) return fail(400, { error: 'Select one or more transactions.' });
		if (categoryId === undefined) return fail(400, { error: 'Choose a category.' });
		await setCategory(db(), ids, categoryId);
		return { updated: ids.length };
	},
	tag: async ({ request }) => {
		const form = await request.formData();
		const ids = form.getAll('ids').map(Number).filter(Number.isInteger);
		const taxTagId = Number(form.get('taxTagId'));
		if (!ids.length) return fail(400, { error: 'Select one or more transactions.' });
		if (!taxTagId) return fail(400, { error: 'Choose a tax tag.' });
		await setTaxTag(db(), ids, taxTagId);
		return { updated: ids.length };
	}
};
