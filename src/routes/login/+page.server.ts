import { fail, redirect } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { config } from '$lib/server/config';
import {
	SESSION_COOKIE,
	SESSION_MAX_AGE_SECONDS,
	checkPassword,
	createSessionToken
} from '$lib/server/auth';
import type { Actions, PageServerLoad } from './$types';

function safeRedirect(target: string | null): string {
	return target && target.startsWith('/') && !target.startsWith('//') ? target : '/';
}

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.authenticated) redirect(303, safeRedirect(url.searchParams.get('redirectTo')));
};

export const actions: Actions = {
	login: async ({ request, cookies, url }) => {
		const cfg = config();
		const password = String((await request.formData()).get('password') ?? '');
		if (!cfg.APP_PASSWORD || !checkPassword(password, cfg.APP_PASSWORD)) {
			return fail(401, { error: 'Wrong password' });
		}
		cookies.set(SESSION_COOKIE, createSessionToken(cfg.SESSION_SECRET!), {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: !dev,
			maxAge: SESSION_MAX_AGE_SECONDS
		});
		redirect(303, safeRedirect(url.searchParams.get('redirectTo')));
	},
	logout: async ({ cookies }) => {
		cookies.delete(SESSION_COOKIE, { path: '/' });
		redirect(303, '/login');
	}
};
