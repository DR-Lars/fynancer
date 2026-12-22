import { fail, redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { bankClient, bankRedirectUrl } from '$lib/server/bankSyncClient';
import {
	BankSyncError,
	CONSENT_WARN_DAYS,
	listConnections,
	removeConnection,
	startConnection,
	syncConnection
} from '$lib/server/services/bankSync';
import { refreshDerived } from '$lib/server/services/categorize';
import { EnableBankingError, type Aspsp } from '$lib/server/services/enableBanking';
import type { Actions, PageServerLoad } from './$types';

function client() {
	try {
		return { client: bankClient(), error: null as string | null };
	} catch (e) {
		return { client: null, error: (e as Error).message };
	}
}

export const load: PageServerLoad = async ({ url }) => {
	const { client: c, error } = client();
	const country = (url.searchParams.get('country') ?? 'BE').toUpperCase().slice(0, 2);
	let aspsps: Aspsp[] = [];
	let aspspError: string | null = null;
	if (c) {
		try {
			aspsps = (await c.aspsps(country)).sort((a, b) => a.name.localeCompare(b.name));
		} catch (e) {
			aspspError = (e as Error).message;
		}
	}
	return {
		configured: !!c,
		configError: error,
		redirectUrl: bankRedirectUrl(),
		country,
		aspsps: aspsps.map((a) => ({
			name: a.name,
			country: a.country,
			days: a.maximum_consent_validity ? Math.floor(a.maximum_consent_validity / 86_400) : null
		})),
		aspspError,
		connections: await listConnections(db()),
		warnDays: CONSENT_WARN_DAYS,
		now: new Date()
	};
};

const idOf = (f: FormData) => Number(f.get('id'));

export const actions: Actions = {
	connect: async ({ request }) => {
		const f = await request.formData();
		const [name, country] = String(f.get('aspsp') ?? '').split('|');
		const c = client().client;
		const redirectUrl = bankRedirectUrl();
		if (!c) return fail(400, { error: 'Enable Banking is not set up.' });
		if (!redirectUrl)
			return fail(400, { error: 'Set ORIGIN first: the bank needs a return address.' });
		if (!name || !country) return fail(400, { error: 'Choose a bank.' });
		let url: string;
		try {
			const aspsp = (await c.aspsps(country)).find((a) => a.name === name);
			if (!aspsp) return fail(400, { error: `${name} is not offered for ${country}.` });
			url = await startConnection(db(), c, aspsp, redirectUrl);
		} catch (e) {
			if (e instanceof EnableBankingError) return fail(502, { error: e.message });
			throw e;
		}
		redirect(303, url);
	},
	sync: async ({ request }) => {
		const c = client().client;
		if (!c) return fail(400, { error: 'Enable Banking is not set up.' });
		const id = idOf(await request.formData());
		try {
			const r = await syncConnection(db(), c, id);
			const inserted = r.reduce((s, x) => s + x.inserted, 0);
			await refreshDerived(db());
			return {
				synced: id,
				inserted,
				fetched: r.reduce((s, x) => s + x.fetched, 0)
			};
		} catch (e) {
			if (e instanceof EnableBankingError || e instanceof BankSyncError) {
				await refreshDerived(db());
				return fail(502, { error: e.message });
			}
			throw e;
		}
	},
	remove: async ({ request }) => {
		const id = idOf(await request.formData());
		await removeConnection(db(), client().client, id);
		await refreshDerived(db());
		return { removed: true };
	}
};
