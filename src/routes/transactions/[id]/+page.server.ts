import { error, fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { listCategories } from '$lib/server/services/categories';
import { setCategory, setSplit, SplitError } from '$lib/server/services/categorize';
import { getTransaction } from '$lib/server/services/transactions';
import { listAccounts } from '$lib/server/services/accounts';
import {
	LinkError,
	linkTransaction,
	linkedTrade,
	listSecurities,
	unlinkTransaction
} from '$lib/server/services/links';
import {
	excludeTaxTag,
	listTaxTags,
	resetTaxTag,
	setTaxTag,
	taxTagsFor
} from '$lib/server/services/taxTags';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params }) => {
	const t = await getTransaction(db(), Number(params.id));
	if (!t) error(404, 'Transaction not found');
	const [categories, accounts, securities, trade, taxTags, tagged] = await Promise.all([
		listCategories(db()),
		listAccounts(db()),
		listSecurities(db()),
		linkedTrade(db(), t.id),
		listTaxTags(db()),
		taxTagsFor(db(), t.id)
	]);
	const own = accounts.find((a) => a.id === t.accountId);
	const isBusiness = own?.role === 'business';
	return {
		t,
		categories,
		securities,
		trade,
		taxTags: taxTags.map((g) => ({ id: g.id, name: g.name, description: g.description })),
		tagged,
		// Accounts this transaction can be coupled to (same personal/business scope).
		linkTargets: accounts
			.filter((a) => a.isOwn && a.id !== t.accountId && (a.role === 'business') === isBusiness)
			.map((a) => ({ id: a.id, name: a.name, type: a.type }))
	};
};

function euroToCents(v: FormDataEntryValue): number {
	return Math.round(Number(String(v).trim().replace(',', '.')) * 100);
}

export const actions: Actions = {
	tag: async ({ request, params }) => {
		const form = await request.formData();
		const taxTagId = Number(form.get('taxTagId'));
		if (!taxTagId) return fail(400, { tagError: 'Choose a tax tag.' });
		const raw = String(form.get('amount') ?? '').trim();
		let amountCents: number | undefined;
		if (raw) {
			amountCents = euroToCents(raw);
			if (!Number.isFinite(amountCents)) return fail(400, { tagError: 'Enter a valid amount.' });
		}
		await setTaxTag(db(), [Number(params.id)], taxTagId, amountCents);
	},
	untag: async ({ request, params }) => {
		const taxTagId = Number((await request.formData()).get('taxTagId'));
		if (taxTagId) await excludeTaxTag(db(), Number(params.id), taxTagId);
	},
	resetTag: async ({ request, params }) => {
		const taxTagId = Number((await request.formData()).get('taxTagId'));
		if (taxTagId) await resetTaxTag(db(), Number(params.id), taxTagId);
	},
	category: async ({ request, params }) => {
		const v = String((await request.formData()).get('categoryId') ?? '');
		await setCategory(db(), [Number(params.id)], v === 'auto' ? null : Number(v));
	},
	link: async ({ request, params }) => {
		const form = await request.formData();
		const accountId = Number(form.get('accountId'));
		const security = String(form.get('security') ?? '');
		try {
			await linkTransaction(db(), {
				transactionId: Number(params.id),
				accountId,
				securityId: /^\d+$/.test(security) ? Number(security) : undefined,
				newSecurity:
					security === 'new'
						? { symbol: String(form.get('symbol') ?? ''), name: String(form.get('fundName') ?? '') }
						: undefined,
				quantity: String(form.get('quantity') ?? '').replace(',', '.') || undefined
			});
		} catch (e) {
			if (e instanceof LinkError) return fail(400, { linkError: e.message });
			throw e;
		}
	},
	unlink: async ({ params }) => {
		await unlinkTransaction(db(), Number(params.id));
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
