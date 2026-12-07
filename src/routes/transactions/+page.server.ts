import { db } from '$lib/server/db/client';
import { listAccounts } from '$lib/server/services/accounts';
import { listTransactions } from '$lib/server/services/transactions';
import type { PageServerLoad } from './$types';

const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export const load: PageServerLoad = async ({ url }) => {
	const q = url.searchParams;
	const filter = {
		accountId: Number(q.get('account')) || undefined,
		from: isoDate(q.get('from')),
		to: isoDate(q.get('to')),
		search: q.get('q') ?? undefined,
		page: Number(q.get('page')) || 1
	};
	const [result, accounts] = await Promise.all([
		listTransactions(db(), filter),
		listAccounts(db())
	]);
	return { ...result, accounts, filter };
};
