import { fail } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { recurringOccurrences, transactions } from '$lib/server/db/schema';
import { dismissRecurring, listRecurring, restoreDismissed } from '$lib/server/services/recurring';
import { refreshDerived } from '$lib/server/services/categorize';
import { eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const series = await listRecurring(db());
	const occurrences = await db()
		.select({
			seriesId: recurringOccurrences.seriesId,
			id: transactions.id,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents
		})
		.from(recurringOccurrences)
		.innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
		.orderBy(sql`${transactions.bookingDate} desc`);
	const bySeries = Map.groupBy(occurrences, (o) => o.seriesId);
	return { series: series.map((s) => ({ ...s, payments: bySeries.get(s.id) ?? [] })) };
};

export const actions: Actions = {
	dismiss: async ({ request }) => {
		const key = String((await request.formData()).get('key') ?? '');
		if (!key) return fail(400, { error: 'Invalid series.' });
		await dismissRecurring(db(), key);
	},
	restore: async () => {
		await restoreDismissed(db());
		await refreshDerived(db());
	}
};
