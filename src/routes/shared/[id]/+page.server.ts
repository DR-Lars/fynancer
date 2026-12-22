import { error, fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import {
	addSharedCost,
	deletePerson,
	personLedger,
	recordSettlement,
	removeSettlement,
	removeSharedCost,
	savePerson,
	SharedError
} from '$lib/server/services/shared';
import { listCategories } from '$lib/server/services/categories';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const data = await personLedger(db(), Number(params.id));
	if (!data) error(404, 'Person not found');
	const categories = (await listCategories(db())).filter((c) => c.kind === 'expense');
	return { ...data, categories: categories.map((c) => ({ id: c.id, label: c.label })) };
};

/** "12,50" → 1250 (positive); invalid or empty → null. */
function cents(v: FormDataEntryValue | null): number | null {
	const s = String(v ?? '')
		.trim()
		.replace(/\./g, '')
		.replace(',', '.');
	const n = Math.round(Number(s) * 100);
	return s && Number.isFinite(n) && n > 0 ? n : null;
}
const isoDate = (v: FormDataEntryValue | null) => {
	const s = String(v ?? '');
	return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

async function run(fn: () => Promise<unknown>) {
	try {
		await fn();
	} catch (e) {
		if (e instanceof SharedError) return fail(400, { error: e.message });
		throw e;
	}
}

export const actions: Actions = {
	edit: async ({ request, params }) => {
		const f = await request.formData();
		return run(() =>
			savePerson(db(), Number(params.id), {
				name: String(f.get('name') ?? ''),
				iban: String(f.get('iban') ?? ''),
				note: String(f.get('note') ?? '')
			})
		);
	},
	delete: async ({ params }) => {
		await deletePerson(db(), Number(params.id));
		redirect(303, '/shared');
	},
	addCost: async ({ request, params }) => {
		const f = await request.formData();
		const date = isoDate(f.get('date'));
		const share = cents(f.get('share'));
		if (!date || !share) return fail(400, { error: 'Enter a date and the share.' });
		// "they" paid → you owe them your share; "me" (cash) → they owe you theirs.
		const sign = f.get('paidBy') === 'them' ? -1 : 1;
		return run(() =>
			addSharedCost(db(), {
				personId: Number(params.id),
				date,
				description: String(f.get('description') ?? '').trim() || null,
				totalCents: cents(f.get('total')),
				amountCents: sign * share,
				categoryId: Number(f.get('categoryId')) || null
			})
		);
	},
	settleCash: async ({ request, params }) => {
		const f = await request.formData();
		const date = isoDate(f.get('date'));
		const amount = cents(f.get('amount'));
		if (!date || !amount) return fail(400, { error: 'Enter a date and an amount.' });
		const sign = f.get('direction') === 'toThem' ? -1 : 1;
		return run(() =>
			recordSettlement(db(), {
				personId: Number(params.id),
				date,
				amountCents: sign * amount,
				note: String(f.get('note') ?? '') || 'Cash'
			})
		);
	},
	settleTx: async ({ request, params }) => {
		const id = Number((await request.formData()).get('transactionId'));
		return run(() => recordSettlement(db(), { personId: Number(params.id), transactionId: id }));
	},
	removeCost: async ({ request }) => {
		await removeSharedCost(db(), Number((await request.formData()).get('id')));
	},
	removeSettlement: async ({ request }) => {
		await removeSettlement(db(), Number((await request.formData()).get('id')));
	}
};
