import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { BANK_NAMES, type BankId } from '$lib/server/import';
import {
	ACCOUNT_TYPES,
	listAccounts,
	updateAccount,
	type AccountType
} from '$lib/server/services/accounts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	accounts: (await listAccounts(db())).map((a) => ({
		...a,
		bankName: BANK_NAMES[a.bank as BankId] ?? a.bank
	})),
	types: ACCOUNT_TYPES
});

export const actions: Actions = {
	update: async ({ request }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const name = String(form.get('name') ?? '').trim();
		const type = String(form.get('type')) as AccountType;
		if (!Number.isInteger(id) || !name || !ACCOUNT_TYPES.includes(type)) {
			return fail(400, { error: 'Invalid account data.' });
		}
		await updateAccount(db(), id, { name, type, isOwn: form.get('isOwn') === 'on' });
		return { saved: id };
	}
};
