import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { refreshDerived, setCategory } from '$lib/server/services/categorize';
import { acceptSuggestions, reviewQueue } from '$lib/server/services/learning';
import { AUTO_APPLY, SUGGEST } from '$lib/server/services/similarity';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const [queue, categories, accounts] = await Promise.all([
		reviewQueue(db()),
		listCategories(db()),
		listAccounts(db())
	]);
	return {
		...queue,
		categories: categories.filter((c) => !c.systemKey),
		accountNames: Object.fromEntries(accounts.map((a) => [a.id, a.name])),
		thresholds: { auto: AUTO_APPLY, suggest: SUGGEST }
	};
};

/** Pairs "transactionId:categoryId" from the form. */
function readPairs(form: FormData, key: string) {
	return form
		.getAll(key)
		.map((v) => String(v).split(':').map(Number))
		.filter(([t, c]) => Number.isInteger(t) && Number.isInteger(c) && c > 0)
		.map(([transactionId, categoryId]) => ({ transactionId, categoryId }));
}

export const actions: Actions = {
	accept: async ({ request }) => {
		const pairs = readPairs(await request.formData(), 'pair');
		if (!pairs.length) return fail(400, { error: 'Nothing selected.' });
		await acceptSuggestions(db(), pairs);
		await refreshDerived(db());
		return { accepted: pairs.length };
	},
	set: async ({ request }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const categoryId = Number(form.get('categoryId'));
		if (!Number.isInteger(id) || !categoryId) return fail(400, { error: 'Choose a category.' });
		await setCategory(db(), [id], categoryId);
		return { accepted: 1 };
	}
};
