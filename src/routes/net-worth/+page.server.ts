import { db } from '$lib/server/db/client';
import { netWorth } from '$lib/server/services/netWorth';
import { currentPositions } from '$lib/server/services/portfolio';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const months = Math.min(Math.max(Number(url.searchParams.get('months')) || 24, 3), 120);
	const [nw, positions] = await Promise.all([netWorth(db(), months), currentPositions(db())]);
	return { months, ...nw, positions };
};
