import { fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import type { RuleConditions } from '$lib/server/db/schema';
import { listAccounts } from '$lib/server/services/accounts';
import { listCategories } from '$lib/server/services/categories';
import { refreshDerived } from '$lib/server/services/categorize';
import { deleteRule, listRules, previewRule, saveRule } from '$lib/server/services/rules';
import { listTaxTags } from '$lib/server/services/taxTags';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const [rules, categories, accounts, taxTags] = await Promise.all([
		listRules(db()),
		listCategories(db()),
		listAccounts(db()),
		listTaxTags(db())
	]);
	const q = url.searchParams;
	const editId = Number(q.get('edit')) || null;
	const editing = editId ? (rules.find((r) => r.id === editId) ?? null) : null;

	// "Create rule from this transaction" passes the conditions in the URL.
	const prefill: RuleConditions | null = q.has('new')
		? {
				counterpartyIban: q.get('iban') || undefined,
				textContains: q.get('text') || undefined,
				transactionType: q.get('type') || undefined,
				direction: (q.get('direction') as 'in' | 'out') || undefined
			}
		: null;

	return {
		rules,
		categories: categories.filter((c) => c.kind !== 'transfer' || !c.systemKey),
		accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
		taxTags: taxTags.map((t) => ({ id: t.id, name: t.name })),
		editing,
		prefill,
		prefillName: q.get('name') ?? '',
		prefillTaxTagId: Number(q.get('tax')) || null,
		showForm: !!editing || !!prefill
	};
};

function euroToCents(v: FormDataEntryValue | null): number | undefined {
	const s = String(v ?? '')
		.trim()
		.replace(',', '.');
	if (!s) return undefined;
	const n = Math.round(Number(s) * 100);
	return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function readRule(form: FormData) {
	const str = (k: string) => String(form.get(k) ?? '').trim() || undefined;
	const conditions: RuleConditions = {
		accountId: Number(form.get('accountId')) || undefined,
		direction: (str('direction') as 'in' | 'out' | undefined) ?? undefined,
		counterpartyIban: str('counterpartyIban')?.replace(/\s+/g, '').toUpperCase(),
		textContains: str('textContains'),
		transactionType: str('transactionType'),
		structuredReference: str('structuredReference')?.replace(/\D/g, ''),
		minAmountCents: euroToCents(form.get('minAmount')),
		maxAmountCents: euroToCents(form.get('maxAmount'))
	};
	// Drop empty keys so the stored JSON stays readable.
	for (const k of Object.keys(conditions) as (keyof RuleConditions)[]) {
		if (conditions[k] === undefined) delete conditions[k];
	}
	return {
		id: Number(form.get('id')) || null,
		name: str('name') ?? '',
		categoryId: Number(form.get('categoryId')) || null,
		taxTagId: Number(form.get('taxTagId')) || null,
		priority: Number(form.get('priority')) || 100,
		enabled: form.get('enabled') === 'on',
		conditions
	};
}

export const actions: Actions = {
	preview: async ({ request }) => {
		const rule = readRule(await request.formData());
		if (!Object.keys(rule.conditions).length)
			return fail(400, { error: 'Set at least one condition.' });
		const p = await previewRule(db(), rule.conditions);
		return { preview: p };
	},
	save: async ({ request }) => {
		const rule = readRule(await request.formData());
		if (!rule.name) return fail(400, { error: 'Give the rule a name.' });
		if (!rule.categoryId && !rule.taxTagId)
			return fail(400, { error: 'Choose a category, a tax tag, or both.' });
		if (!Object.keys(rule.conditions).length)
			return fail(400, { error: 'Set at least one condition.' });
		const { id, ...input } = rule;
		await saveRule(db(), id, input);
		await refreshDerived(db());
		redirect(303, '/rules');
	},
	delete: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		if (!Number.isInteger(id)) return fail(400, { error: 'Invalid rule.' });
		await deleteRule(db(), id);
		await refreshDerived(db());
	}
};
