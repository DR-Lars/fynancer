import { config } from '$lib/server/config';
import { db } from '$lib/server/db/client';
import { newAlertCount } from '$lib/server/services/alerts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => ({
	authenticated: locals.authenticated,
	loginEnabled: !!config().APP_PASSWORD,
	newAlerts: locals.authenticated ? await newAlertCount(db()) : 0
});
