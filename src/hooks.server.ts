import { redirect, type Handle, type ServerInit } from '@sveltejs/kit';
import { building } from '$app/environment';
import { config } from '$lib/server/config';
import { db, runMigrations } from '$lib/server/db/client';
import { ensureDefaultCategories } from '$lib/server/services/categories';
import { ensureDefaultTaxTags } from '$lib/server/services/taxTags';
import { startScheduler } from '$lib/server/scheduler';
import { SESSION_COOKIE, verifySessionToken } from '$lib/server/auth';

export const init: ServerInit = async () => {
	if (building) return;
	const cfg = config();
	if (!cfg.APP_PASSWORD) {
		console.warn('[fynancer] APP_PASSWORD is not set: login is disabled (development only).');
	}
	await runMigrations();
	await ensureDefaultCategories(db());
	await ensureDefaultTaxTags(db());
	startScheduler();
};

const PUBLIC_PATHS = ['/login'];

export const handle: Handle = async ({ event, resolve }) => {
	const cfg = config();
	// The MCP endpoint has its own bearer token (MCP_TOKEN), not the login cookie.
	if (event.url.pathname === '/mcp') {
		event.locals.authenticated = false;
		return resolve(event);
	}
	if (!cfg.APP_PASSWORD) {
		event.locals.authenticated = true;
		return resolve(event);
	}

	event.locals.authenticated = verifySessionToken(
		event.cookies.get(SESSION_COOKIE),
		cfg.SESSION_SECRET!
	);

	if (!event.locals.authenticated && !PUBLIC_PATHS.includes(event.url.pathname)) {
		const target = event.url.pathname + event.url.search;
		redirect(303, `/login?redirectTo=${encodeURIComponent(target)}`);
	}
	return resolve(event);
};
