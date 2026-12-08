import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { BANK_NAMES, type BankId } from '$lib/server/import';
import {
	ACCOUNT_TYPES,
	AccountError,
	createAccount,
	listAccounts,
	updateAccount,
	type AccountType
} from '$lib/server/services/accounts';
import { refreshDerived } from '$lib/server/services/categorize';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	accounts: (await listAccounts(db())).map((a) => ({
		...a,
		bankName: BANK_NAMES[a.bank as BankId] ?? a.bank
	})),
	types: ACCOUNT_TYPES
});

function readType(form: FormData): AccountType | null {
	const type = String(form.get('type')) as AccountType;
	return ACCOUNT_TYPES.includes(type) ? type : null;
}

export const actions: Actions = {
	update: async ({ request }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const name = String(form.get('name') ?? '').trim();
		const type = readType(form);
		if (!Number.isInteger(id) || !name || !type)
			return fail(400, { error: 'Invalid account data.' });
		try {
			await updateAccount(db(), id, {
				name,
				type,
				isOwn: form.get('isOwn') === 'on',
				iban: form.has('iban') ? String(form.get('iban')) : undefined
			});
		} catch (e) {
			if (e instanceof AccountError) return fail(400, { error: e.message });
			throw e;
		}
		await refreshDerived(db());
		return { saved: id };
	},

	create: async ({ request }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const bank = String(form.get('bank') ?? '').trim() || 'other';
		const type = readType(form);
		if (!name || !type) return fail(400, { error: 'Give the account a name.' });
		try {
			await createAccount(db(), { bank, name, iban: String(form.get('iban') ?? ''), type });
		} catch (e) {
			if (e instanceof AccountError) return fail(400, { error: e.message });
			throw e;
		}
		await refreshDerived(db());
		return { created: true };
	}
};
