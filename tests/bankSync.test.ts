import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { matchTwins } from '../src/lib/server/import/twins';
import {
	apiAmountCents,
	bankIdFor,
	flatten,
	mapTransaction,
	pickBalance,
	syncDedupHashes
} from '../src/lib/server/import/enableBanking';
import {
	EnableBankingClient,
	EnableBankingError,
	signJwt,
	type EbTransaction
} from '../src/lib/server/services/enableBanking';

const row = (bookingDate: string, amountCents: number, counterpartyIban: string | null = null) => ({
	bookingDate,
	amountCents,
	counterpartyIban
});

describe('matchTwins', () => {
	it('pairs the same payment across sources, closest date first', () => {
		const m = matchTwins(
			[row('2026-12-02', -1035), row('2026-12-03', -1035), row('2026-12-05', -5000)],
			[
				{ id: 1, ...row('2026-12-03', -1035) },
				{ id: 2, ...row('2026-12-02', -1035) },
				{ id: 3, ...row('2026-12-20', -5000) }
			]
		);
		expect([...m]).toEqual([
			[0, 2],
			[1, 1]
		]);
	});

	it('never matches different counterparties or the same row twice', () => {
		const m = matchTwins(
			[row('2026-12-02', -100, 'BE01'), row('2026-12-02', -100, 'BE02'), row('2026-12-02', -100)],
			[{ id: 7, ...row('2026-12-03', -100, 'BE02') }]
		);
		expect([...m]).toEqual([[1, 7]]);
	});
});

const tx = (over: Partial<EbTransaction> = {}): EbTransaction => ({
	entry_reference: 'E1',
	transaction_amount: { currency: 'EUR', amount: '12.30' },
	credit_debit_indicator: 'DBIT',
	status: 'BOOK',
	booking_date: '2026-12-01',
	value_date: '2026-11-30',
	creditor: { name: 'Colruyt' },
	creditor_account: { iban: 'be12 3456 7890 1234' },
	debtor: { name: 'Lars' },
	debtor_account: { iban: 'BE99' },
	remittance_information: ['+++090/9337/55493+++', 'card 1234'],
	...over
});

describe('Enable Banking mapping', () => {
	it('reads API amounts', () => {
		expect(apiAmountCents('12.3')).toBe(1230);
		expect(apiAmountCents('-0.05')).toBe(-5);
		expect(apiAmountCents('219.350')).toBe(21935);
		expect(apiAmountCents('-0.125')).toBe(-13);
		expect(apiAmountCents('7')).toBe(700);
		expect(() => apiAmountCents('1,00')).toThrow();
	});

	it('maps a payment and a credit to our row shape', () => {
		const out = mapTransaction(tx(), 1);
		expect(out).toMatchObject({
			bookingDate: '2026-12-01',
			valueDate: '2026-11-30',
			amountCents: -1230,
			counterpartyName: 'Colruyt',
			counterpartyIban: 'BE12345678901234',
			structuredReference: '090933755493',
			bankReference: 'E1',
			status: 'booked'
		});
		expect(out.raw['transaction_amount.amount']).toBe('12.30');
		const credit = mapTransaction(tx({ credit_debit_indicator: 'CRDT' }), 2);
		expect(credit).toMatchObject({
			amountCents: 1230,
			counterpartyName: 'Lars',
			counterpartyIban: 'BE99'
		});
	});

	it('gives stable keys with their own prefix', () => {
		const rows = [
			mapTransaction(tx(), 1),
			mapTransaction(tx({ entry_reference: null }), 2),
			mapTransaction(tx({ entry_reference: null }), 3)
		];
		const h = syncDedupHashes(rows);
		expect(h.every((x) => x.startsWith('eb:'))).toBe(true);
		expect(new Set(h).size).toBe(3);
		expect(syncDedupHashes(rows)).toEqual(h);
	});

	it('flattens nested objects', () => {
		expect(flatten({ a: { b: 1 }, c: ['x', 'y'], d: [{ e: 2 }], f: null })).toEqual({
			'a.b': '1',
			c: 'x | y',
			'd[0].e': '2'
		});
	});

	it('prefers the booked balance', () => {
		const b = pickBalance(
			[
				{ balance_type: 'ITAV', balance_amount: { currency: 'EUR', amount: '5.00' } },
				{
					balance_type: 'CLBD',
					balance_amount: { currency: 'EUR', amount: '-1.50' },
					reference_date: '2026-12-20'
				}
			],
			'2026-12-22'
		);
		expect(b).toEqual({ date: '2026-12-20', cents: -150, type: 'CLBD' });
		expect(pickBalance([], '2026-12-22')).toBeNull();
	});

	it('knows our banks', () => {
		expect(bankIdFor('ING')).toBe('ing');
		expect(bankIdFor('KBC Brussels')).toBe('kbc');
		expect(bankIdFor('Hello bank!')).toBe('hellobank');
		expect(bankIdFor('Some Bank')).toBe('some-bank');
	});
});

describe('Enable Banking client', () => {
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

	it('signs a JWT the API accepts', () => {
		const jwt = signJwt('app-1', privateKey, Date.UTC(2026, 11, 22));
		const [h, p, s] = jwt.split('.');
		expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
			typ: 'JWT',
			alg: 'RS256',
			kid: 'app-1'
		});
		const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
		expect(payload).toMatchObject({ iss: 'enablebanking.com', aud: 'api.enablebanking.com' });
		expect(payload.exp - payload.iat).toBeLessThanOrEqual(86_400);
		const v = createVerify('RSA-SHA256');
		v.update(`${h}.${p}`);
		expect(v.verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
	});

	it('follows continuation keys and recognises an ended consent', async () => {
		const calls: string[] = [];
		const fetchImpl = (async (url: string) => {
			calls.push(url);
			if (url.includes('/accounts/gone/')) {
				return new Response(
					JSON.stringify({ error: 'EXPIRED_SESSION', message: 'Session expired' }),
					{
						status: 401
					}
				);
			}
			const second = url.includes('continuation_key=k2');
			return new Response(
				JSON.stringify({
					transactions: [tx({ entry_reference: second ? 'E2' : 'E1' })],
					continuation_key: second ? null : 'k2'
				}),
				{ status: 200 }
			);
		}) as unknown as typeof fetch;
		const c = new EnableBankingClient(
			{ appId: 'app-1', privateKey: pem, apiUrl: 'https://eb.test' },
			fetchImpl
		);
		const rows = await c.transactions('acc', '2026-12-01');
		expect(rows.map((r) => r.entry_reference)).toEqual(['E1', 'E2']);
		expect(calls[0]).toBe(
			'https://eb.test/accounts/acc/transactions?date_from=2026-12-01&transaction_status=BOOK'
		);
		const err = await c.transactions('gone', '2026-12-01').catch((e) => e);
		expect(err).toBeInstanceOf(EnableBankingError);
		expect((err as EnableBankingError).consentGone).toBe(true);
	});

	it('refuses an unreadable key', () => {
		expect(() => new EnableBankingClient({ appId: 'a', privateKey: 'nope' })).toThrow(/PEM/);
	});
});
