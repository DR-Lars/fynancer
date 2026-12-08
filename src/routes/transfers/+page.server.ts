import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { refreshDerived } from '$lib/server/services/categorize';
import { confirmTransfer, listTransfers, rejectTransfer } from '$lib/server/services/transfers';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({ transfers: await listTransfers(db()) });

const idFrom = async (request: Request) => Number((await request.formData()).get('id'));

export const actions: Actions = {
	confirm: async ({ request }) => {
		const id = await idFrom(request);
		if (!Number.isInteger(id)) return fail(400, { error: 'Invalid transfer.' });
		await confirmTransfer(db(), id);
		await refreshDerived(db());
	},
	reject: async ({ request }) => {
		const id = await idFrom(request);
		if (!Number.isInteger(id)) return fail(400, { error: 'Invalid transfer.' });
		await rejectTransfer(db(), id);
		await refreshDerived(db());
	},
	rerun: async () => {
		const r = await refreshDerived(db());
		return { rerun: r };
	}
};
