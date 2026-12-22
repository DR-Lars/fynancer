import { readFileSync } from 'node:fs';
import { config } from './config';
import { EnableBankingClient } from './services/enableBanking';

/** PEM text from ENABLE_BANKING_PRIVATE_KEY (\n escapes allowed) or ENABLE_BANKING_KEY_FILE. */
export function enableBankingKey(): string | undefined {
	const c = config();
	if (c.ENABLE_BANKING_PRIVATE_KEY) return c.ENABLE_BANKING_PRIVATE_KEY.replace(/\\n/g, '\n');
	if (c.ENABLE_BANKING_KEY_FILE) return readFileSync(c.ENABLE_BANKING_KEY_FILE, 'utf8');
	return undefined;
}

/** The Enable Banking client, or null when it isn't set up. Throws when the key is unusable. */
export function bankClient(): EnableBankingClient | null {
	const c = config();
	if (!c.ENABLE_BANKING_APP_ID) return null;
	const privateKey = enableBankingKey();
	if (!privateKey) return null;
	return new EnableBankingClient({
		appId: c.ENABLE_BANKING_APP_ID,
		privateKey,
		apiUrl: c.ENABLE_BANKING_API_URL
	});
}

/** Where the bank sends the browser back after consent; must be registered at Enable Banking. */
export function bankRedirectUrl(): string | null {
	const origin = config().ORIGIN;
	return origin ? origin.replace(/\/+$/, '') + '/sync/callback' : null;
}
