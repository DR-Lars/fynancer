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
import {
	listPeople,
	recordSettlement,
	removeSettlement,
	removeSharedCost,
	savePerson,
	shareTransaction,
	SharedError,
	sharingFor
} from '$lib/server/services/shared';
import {
	deleteDocument,
	DocumentError,
	documentsFor,
	listDocuments,
	updateDocument,
	uploadDocument
} from '$lib/server/services/documents';
import { readFiles } from '$lib/server/documentForm';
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
	const [people, sharing, documents, waiting] = await Promise.all([
		listPeople(db()),
		sharingFor(db(), t.id),
		documentsFor(db(), t.id),
		listDocuments(db(), 'unlinked')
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
		people: people.map((p) => ({ id: p.id, name: p.name, iban: p.iban })),
		sharing,
		documents,
		waitingDocuments: waiting.map((d) => ({
			id: d.id,
			filename: d.filename,
			amountCents: d.amountCents,
			docDate: d.docDate
		})),
		// Accounts this transaction can be coupled to (same personal/business scope).
		linkTargets: accounts
			.filter((a) => a.isOwn && a.id !== t.accountId && (a.role === 'business') === isBusiness)
			.map((a) => ({ id: a.id, name: a.name, type: a.type }))
	};
};

function euroToCents(v: FormDataEntryValue): number {
	return Math.round(Number(String(v).trim().replace(',', '.')) * 100);
}

/** The person from the form: an existing one, or a new one by name. */
async function personFrom(form: FormData): Promise<number> {
	const id = Number(form.get('personId'));
	if (id) return id;
	const name = String(form.get('newPerson') ?? '').trim();
	if (!name) throw new SharedError('Choose a person or type a new name.');
	return savePerson(db(), null, { name });
}

export const actions: Actions = {
	attach: async ({ request, params }) => {
		const form = await request.formData();
		const t = await getTransaction(db(), Number(params.id));
		if (!t) error(404, 'Transaction not found');
		const files = readFiles(form);
		if (!files.length) return fail(400, { docError: 'Choose a file.' });
		const kind = form.get('kind') === 'invoice' ? 'invoice' : 'receipt';
		try {
			for (const f of files) {
				await uploadDocument(
					db(),
					{ filename: f.name, bytes: new Uint8Array(await f.arrayBuffer()) },
					{ kind, transactionId: t.id, amountCents: -t.amountCents, docDate: t.bookingDate }
				);
			}
		} catch (e) {
			if (e instanceof DocumentError) return fail(400, { docError: e.message });
			throw e;
		}
	},
	linkDocument: async ({ request, params }) => {
		const id = Number((await request.formData()).get('documentId'));
		if (id) await updateDocument(db(), id, { transactionId: Number(params.id) });
	},
	unlinkDocument: async ({ request }) => {
		await updateDocument(db(), Number((await request.formData()).get('id')), {
			transactionId: null
		});
	},
	deleteDocument: async ({ request }) => {
		await deleteDocument(db(), Number((await request.formData()).get('id')));
	},
	share: async ({ request, params }) => {
		const form = await request.formData();
		try {
			const personId = await personFrom(form);
			const value = String(form.get('value') ?? '').trim();
			if (form.get('mode') === 'fixed') {
				const c = euroToCents(value);
				if (!Number.isFinite(c) || c <= 0) throw new SharedError('Enter their share in euros.');
				await shareTransaction(db(), Number(params.id), personId, { fixedCents: c });
			} else {
				const pct = Number(value.replace(',', '.') || '50');
				await shareTransaction(db(), Number(params.id), personId, { percent: Math.round(pct) });
			}
		} catch (e) {
			if (e instanceof SharedError) return fail(400, { shareError: e.message });
			throw e;
		}
	},
	unshare: async ({ request }) => {
		await removeSharedCost(db(), Number((await request.formData()).get('id')));
	},
	repayment: async ({ request, params }) => {
		const form = await request.formData();
		try {
			const personId = await personFrom(form);
			await recordSettlement(db(), { personId, transactionId: Number(params.id) });
		} catch (e) {
			if (e instanceof SharedError) return fail(400, { shareError: e.message });
			throw e;
		}
	},
	unrepayment: async ({ request }) => {
		await removeSettlement(db(), Number((await request.formData()).get('id')));
	},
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
