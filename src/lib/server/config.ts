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
		NODE_ENV: z.string().optional(),
		/** Public URL of the app, for links in emails. */
		ORIGIN: z.string().url().optional(),
		/** Postal mail server (3.5): base URL, server API key and sender address. */
		POSTAL_URL: z.string().url().optional(),
		POSTAL_API_KEY: z.string().optional(),
		MAIL_FROM: z.string().optional(),
		/** Set to "false" to switch off the hourly job (monthly report, alert emails). */
		SCHEDULER: z.string().optional(),
		/** Enable Banking (phase 4): application id and its private key (PEM text or a file). */
		ENABLE_BANKING_APP_ID: z.string().optional(),
		ENABLE_BANKING_PRIVATE_KEY: z.string().optional(),
		ENABLE_BANKING_KEY_FILE: z.string().optional(),
		/**
		 * Local AI (phase 5): an OpenAI-compatible API, e.g. Ollama at http://drodysseus:11434/v1.
		 * AI_MODEL must support tool calling (e.g. qwen3:14b); AI_EMBED_MODEL for 5.4.
		 */
		AI_BASE_URL: z.string().url().optional(),
		AI_MODEL: z.string().optional(),
		AI_EMBED_MODEL: z.string().optional(),
		AI_API_KEY: z.string().optional(),
		/** Bearer token for the MCP endpoint /mcp (5.2). Unset = endpoint off. At least 32 characters. */
		MCP_TOKEN: z.string().min(32).optional(),
		/** Only for testing against a stand-in API. */
		ENABLE_BANKING_API_URL: z.string().url().optional()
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
