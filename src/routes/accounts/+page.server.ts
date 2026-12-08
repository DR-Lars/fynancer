import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { BANK_NAMES, type BankId } from '$lib/server/import';
import {
	ACCOUNT_ROLES,
	ACCOUNT_TYPES,
	AccountError,
	createAccount,
	listAccounts,
	updateAccount,
	type AccountRole,
	type AccountType
} from '$lib/server/services/accounts';
import { listRecurring } from '$lib/server/services/recurring';
import { ROLE_LABELS } from '$lib/server/services/savings';
import { refreshDerived } from '$lib/server/services/categorize';
import { currentBalances, setManualBalance } from '$lib/server/services/balances';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const [list, current, recurring] = await Promise.all([
		listAccounts(db()),
		currentBalances(db()),
		listRecurring(db())
	]);
	// What you already move into each account every month (detected), as a target suggestion.
	const monthlyIn = new Map<number, number>();
	for (const r of recurring) {
		if (!r.isTransfer || r.direction !== 'in' || r.status === 'ended') continue;
		const perMonth = Math.round(r.yearlyCents / 12);
		monthlyIn.set(r.accountId, (monthlyIn.get(r.accountId) ?? 0) + perMonth);
	}
	return {
		accounts: list.map((a) => {
			const c = current.get(a.id);
			return {
				...a,
				bankName:
					a.bank === 'keytrade-portfolio'
						? 'Keytrade portfolio'
						: (BANK_NAMES[a.bank as BankId] ?? a.bank),
				// Computed from the latest known balance and the transactions since (or before).
				balanceCents: c?.cents ?? null,
				balanceDate: c?.date ?? null,
				balanceEstimated: c?.estimated ?? false,
				suggestedTargetCents: monthlyIn.get(a.id) ?? null
			};
		}),
		types: ACCOUNT_TYPES,
		roles: ACCOUNT_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] })),
		today: new Date().toISOString().slice(0, 10)
	};
};

function readType(form: FormData): AccountType | null {
	const type = String(form.get('type')) as AccountType;
	return ACCOUNT_TYPES.includes(type) ? type : null;
}

function readRole(form: FormData): AccountRole | null {
	const role = String(form.get('role')) as AccountRole;
	return ACCOUNT_ROLES.includes(role) ? role : null;
}

/** "250" or "1.234,56" → cents; empty → null. */
function readEuro(v: FormDataEntryValue | null): number | null {
	const s = String(v ?? '').trim();
	if (!s) return null;
	const n = Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100);
	return Number.isFinite(n) && n >= 0 ? n : null;
}

function readPercent(v: FormDataEntryValue | null): number | null {
	const n = Number(
		String(v ?? '')
			.trim()
			.replace('%', '')
			.replace(',', '.')
	);
	return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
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
				role: readRole(form) ?? undefined,
				monthlyTargetCents: form.has('target') ? readEuro(form.get('target')) : undefined,
				yearlyCapCents: form.has('cap') ? readEuro(form.get('cap')) : undefined,
				taxRatePct: form.has('rate') ? readPercent(form.get('rate')) : undefined,
				iban: form.has('iban') ? String(form.get('iban')) : undefined
			});
		} catch (e) {
			if (e instanceof AccountError) return fail(400, { error: e.message });
			throw e;
		}
		await refreshDerived(db());
		return { saved: id };
	},

	balance: async ({ request }) => {
		const form = await request.formData();
		const id = Number(form.get('id'));
		const date = String(form.get('date') ?? '');
		const cents = Math.round(
			Number(
				String(form.get('amount') ?? '')
					.trim()
					.replace(/\./g, '')
					.replace(',', '.')
			) * 100
		);
		if (!Number.isInteger(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(cents)) {
			return fail(400, { error: 'Enter a date and an amount, e.g. 1234,56.' });
		}
		await setManualBalance(db(), id, date, cents);
		return { balanceSaved: id };
	},

	create: async ({ request }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const bank = String(form.get('bank') ?? '').trim() || 'other';
		const type = readType(form);
		if (!name || !type) return fail(400, { error: 'Give the account a name.' });
		try {
			await createAccount(db(), {
				bank,
				name,
				iban: String(form.get('iban') ?? ''),
				type,
				role: readRole(form) ?? 'other'
			});
		} catch (e) {
			if (e instanceof AccountError) return fail(400, { error: e.message });
			throw e;
		}
		await refreshDerived(db());
		return { created: true };
	}
};
