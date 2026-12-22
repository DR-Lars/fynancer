/**
 * Minimal client for the Enable Banking API (PSD2 account information, phase 4).
 * https://enablebanking.com/docs/api/reference/
 *
 * Every request carries a JWT signed (RS256) with the application's private key; the key id
 * is the application id. Nothing here touches the database.
 */
import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';

export const ENABLE_BANKING_API = 'https://api.enablebanking.com';

export interface EnableBankingConfig {
	appId?: string;
	/** PEM text of the application's private key. */
	privateKey?: string;
	apiUrl?: string;
}

export const enableBankingConfigured = (c: EnableBankingConfig) => !!c.appId && !!c.privateKey;

export class EnableBankingError extends Error {
	constructor(
		message: string,
		readonly status: number | null = null,
		readonly code: string | null = null
	) {
		super(message);
	}
	/** The consent is gone (expired or revoked at the bank): a new one is needed. */
	get consentGone() {
		return (
			this.status === 401 ||
			this.status === 403 ||
			/EXPIRED_SESSION|CLOSED_SESSION|REVOKED|INVALID_SESSION/i.test(this.code ?? '')
		);
	}
}

export interface Aspsp {
	name: string;
	country: string;
	logo?: string;
	bic?: string;
	psu_types?: string[];
	/** Longest consent the bank gives, in seconds. */
	maximum_consent_validity?: number;
}

export interface EbAccount {
	uid: string;
	account_id?: { iban?: string | null } | null;
	name?: string | null;
	currency?: string | null;
	cash_account_type?: string | null;
}

export interface EbAmount {
	currency: string;
	amount: string;
}

export interface EbTransaction {
	entry_reference?: string | null;
	transaction_id?: string | null;
	transaction_amount: EbAmount;
	credit_debit_indicator: 'CRDT' | 'DBIT';
	status?: string | null;
	booking_date?: string | null;
	value_date?: string | null;
	transaction_date?: string | null;
	creditor?: { name?: string | null } | null;
	creditor_account?: { iban?: string | null } | null;
	creditor_agent?: { bic_fi?: string | null } | null;
	debtor?: { name?: string | null } | null;
	debtor_account?: { iban?: string | null } | null;
	debtor_agent?: { bic_fi?: string | null } | null;
	remittance_information?: string[] | null;
	bank_transaction_code?: { description?: string | null; code?: string | null } | null;
	balance_after_transaction?: EbAmount | null;
	note?: string | null;
}

export interface EbBalance {
	name?: string | null;
	balance_amount: EbAmount;
	balance_type: string;
	reference_date?: string | null;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signJwt(appId: string, key: KeyObject | string, now = Date.now()) {
	const iat = Math.floor(now / 1000);
	const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId }));
	const payload = b64url(
		JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 })
	);
	const signer = createSign('RSA-SHA256');
	signer.update(`${header}.${payload}`);
	return `${header}.${payload}.${b64url(signer.sign(key))}`;
}

export class EnableBankingClient {
	private key: KeyObject;
	private base: string;

	constructor(
		private cfg: EnableBankingConfig,
		private fetchImpl: typeof fetch = fetch
	) {
		if (!cfg.appId || !cfg.privateKey)
			throw new EnableBankingError('Enable Banking is not set up.');
		try {
			this.key = createPrivateKey(cfg.privateKey);
		} catch {
			throw new EnableBankingError('The Enable Banking private key cannot be read (PEM expected).');
		}
		this.base = (cfg.apiUrl ?? ENABLE_BANKING_API).replace(/\/+$/, '');
	}

	private async call<T>(
		method: 'GET' | 'POST' | 'DELETE',
		path: string,
		body?: unknown
	): Promise<T> {
		let res: Response;
		try {
			res = await this.fetchImpl(this.base + path, {
				method,
				headers: {
					Authorization: `Bearer ${signJwt(this.cfg.appId!, this.key)}`,
					'Content-Type': 'application/json',
					Accept: 'application/json'
				},
				body: body === undefined ? undefined : JSON.stringify(body)
			});
		} catch (e) {
			throw new EnableBankingError(`Enable Banking cannot be reached: ${(e as Error).message}`);
		}
		const text = await res.text();
		let data: Record<string, unknown> = {};
		try {
			data = text ? JSON.parse(text) : {};
		} catch {
			/* not JSON */
		}
		if (!res.ok) {
			const code = (data.error as string) ?? (data.code as string) ?? null;
			const msg = (data.message as string) ?? (data.detail as string) ?? text.slice(0, 200);
			throw new EnableBankingError(
				`Enable Banking ${res.status}${code ? ` ${code}` : ''}: ${msg || res.statusText}`,
				res.status,
				code
			);
		}
		return data as T;
	}

	async aspsps(country: string): Promise<Aspsp[]> {
		const r = await this.call<{ aspsps: Aspsp[] }>(
			'GET',
			`/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`
		);
		return r.aspsps ?? [];
	}

	startAuth(p: {
		aspsp: { name: string; country: string };
		validUntil: Date;
		state: string;
		redirectUrl: string;
	}) {
		return this.call<{ url: string; authorization_id?: string }>('POST', '/auth', {
			access: { valid_until: p.validUntil.toISOString() },
			aspsp: p.aspsp,
			state: p.state,
			redirect_url: p.redirectUrl,
			psu_type: 'personal'
		});
	}

	createSession(code: string) {
		return this.call<{
			session_id: string;
			accounts: EbAccount[];
			access?: { valid_until?: string };
			aspsp?: { name: string; country: string };
		}>('POST', '/sessions', { code });
	}

	deleteSession(sessionId: string) {
		return this.call<unknown>('DELETE', `/sessions/${encodeURIComponent(sessionId)}`);
	}

	balances(uid: string) {
		return this.call<{ balances: EbBalance[] }>(
			'GET',
			`/accounts/${encodeURIComponent(uid)}/balances`
		).then((r) => r.balances ?? []);
	}

	/** All booked transactions from `dateFrom` on, following the continuation key. */
	async transactions(uid: string, dateFrom: string): Promise<EbTransaction[]> {
		const out: EbTransaction[] = [];
		let key: string | undefined;
		for (let page = 0; page < 200; page++) {
			const q = new URLSearchParams({ date_from: dateFrom, transaction_status: 'BOOK' });
			if (key) q.set('continuation_key', key);
			const r = await this.call<{
				transactions?: EbTransaction[];
				continuation_key?: string | null;
			}>('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${q}`);
			out.push(...(r.transactions ?? []));
			if (!r.continuation_key) break;
			key = r.continuation_key;
		}
		return out;
	}
}
