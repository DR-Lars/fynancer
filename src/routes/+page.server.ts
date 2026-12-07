import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// The dashboard (work order 1.8) comes later; start on the transactions for now.
export const load: PageServerLoad = () => redirect(307, '/transactions');
