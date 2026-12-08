import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import {
	createCategory,
	deleteCategory,
	listCategories,
	renameCategory,
	type CategoryKind
} from '$lib/server/services/categories';
import { refreshDerived } from '$lib/server/services/categorize';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({ categories: await listCategories(db()) });

const KINDS: CategoryKind[] = ['expense', 'income', 'transfer'];

export const actions: Actions = {
	create: async ({ request }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const parentId = Number(form.get('parentId')) || null;
		const kind = String(form.get('kind') ?? 'expense') as CategoryKind;
		if (!name || !KINDS.includes(kind)) return fail(400, { error: 'Give the category a name.' });
		try {
			await createCategory(db(), { name, parentId, kind });
		} catch {
			return fail(400, { error: `"${name}" already exists there.` });
		}
	},
	rename: async ({ request }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const name = String(form.get('name') ?? '').trim();
		if (!Number.isInteger(id) || !name) return fail(400, { error: 'Invalid name.' });
		try {
			await renameCategory(db(), id, name);
		} catch {
			return fail(400, { error: `"${name}" already exists there.` });
		}
	},
	delete: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		try {
			await deleteCategory(db(), id);
		} catch (e) {
			return fail(400, { error: (e as Error).message });
		}
		await refreshDerived(db());
	}
};
