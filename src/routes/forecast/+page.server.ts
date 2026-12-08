import { db } from '$lib/server/db/client';
import { forecast } from '$lib/server/services/forecast';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const months = Math.min(Math.max(Number(url.searchParams.get('months')) || 3, 1), 12);
	return { months, forecast: await forecast(db(), months) };
};
