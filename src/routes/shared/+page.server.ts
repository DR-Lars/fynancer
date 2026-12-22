import { fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { listPeople, savePerson, SharedError } from '$lib/server/services/shared';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({ people: await listPeople(db()) });

export const actions: Actions = {
	add: async ({ request }) => {
		const f = await request.formData();
		let id: number;
		try {
			id = await savePerson(db(), null, {
				name: String(f.get('name') ?? ''),
				iban: String(f.get('iban') ?? '')
			});
		} catch (e) {
			if (e instanceof SharedError) return fail(400, { error: e.message });
			throw e;
		}
		redirect(303, `/shared/${id}`);
	}
};
