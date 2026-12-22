import { redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { bankClient } from '$lib/server/bankSyncClient';
import { completeConnection, failConnection, syncConnection } from '$lib/server/services/bankSync';
import { refreshDerived } from '$lib/server/services/categorize';
import type { RequestHandler } from './$types';

async function handle(url: URL): Promise<Record<string, string>> {
	const state = url.searchParams.get('state') ?? '';
	const code = url.searchParams.get('code');
	if (!code) {
		if (state) await failConnection(db(), state);
		return {
			error:
				url.searchParams.get('error_description') ??
				url.searchParams.get('error') ??
				'The bank did not give access.'
		};
	}
	const client = bankClient();
	if (!client) return { error: 'Enable Banking is not set up.' };

	let connectionId: number;
	try {
		connectionId = (await completeConnection(db(), client, { code, state })).connectionId;
	} catch (e) {
		return { error: (e as Error).message };
	}
	// First fetch right away, so the result shows at once.
	try {
		const r = await syncConnection(db(), client, connectionId);
		return { connected: String(connectionId), rows: String(r.reduce((s, x) => s + x.inserted, 0)) };
	} catch (e) {
		return { connected: String(connectionId), error: (e as Error).message };
	} finally {
		await refreshDerived(db());
	}
}

/** The bank sends the browser back here after the consent screen. */
export const GET: RequestHandler = async ({ url }) => {
	redirect(303, `/sync?${new URLSearchParams(await handle(url))}`);
};
