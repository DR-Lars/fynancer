import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { transactions } from '$lib/server/db/schema';
import { accountEnvelopes, pensionYears, ROLE_LABELS } from '$lib/server/services/savings';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const months = [6, 12, 24].includes(Number(url.searchParams.get('months')))
		? Number(url.searchParams.get('months'))
		: 12;
	const [r] = await db()
		.select({ last: sql<string | null>`max(${transactions.bookingDate})::text` })
		.from(transactions);
	const lastMonth = (r.last ?? new Date().toISOString()).slice(0, 7);
	const envelopes = await accountEnvelopes(db(), lastMonth, months);
	const year = Number(lastMonth.slice(0, 4));
	const pension = await pensionYears(db(), year);
	return { months, envelopes, roleLabels: ROLE_LABELS, pension, year };
};
