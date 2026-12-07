import { env } from '$env/dynamic/private';
import { building } from '$app/environment';
import { z } from 'zod';

const schema = z
	.object({
		DATABASE_URL: z.string().url(),
		/** Password for the single user. Leave empty to disable login (development only). */
		APP_PASSWORD: z.string().optional(),
		/** Secret used to sign the session cookie. Required when APP_PASSWORD is set. */
		SESSION_SECRET: z.string().optional(),
		NODE_ENV: z.string().optional()
	})
	.refine((c) => !c.APP_PASSWORD || (c.SESSION_SECRET && c.SESSION_SECRET.length >= 32), {
		message: 'SESSION_SECRET must be at least 32 characters when APP_PASSWORD is set'
	})
	.refine((c) => c.NODE_ENV !== 'production' || !!c.APP_PASSWORD, {
		message: 'APP_PASSWORD is required in production'
	});

export type Config = z.infer<typeof schema>;

let cached: Config | undefined;

export function config(): Config {
	if (building) {
		throw new Error('config() must not be called while building');
	}
	if (!cached) {
		const parsed = schema.safeParse(env);
		if (!parsed.success) {
			const issues = parsed.error.issues.map(
				(i) => `- ${i.path.join('.') || 'config'}: ${i.message}`
			);
			throw new Error(`Invalid configuration:\n${issues.join('\n')}`);
		}
		cached = parsed.data;
	}
	return cached;
}
