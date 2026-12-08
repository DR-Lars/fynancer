import { describe, expect, it } from 'vitest';
import { matchTransfers, type TransferCandidate } from '../src/lib/server/services/transfers';
import { ruleMatches, type RuleSubject } from '../src/lib/server/services/rules';

const own = [
	{ id: 1, iban: 'BE11111111111111', name: 'KBC' },
	{ id: 2, iban: 'BE22222222222222', name: 'ING' },
	{ id: 3, iban: null, name: 'Keytrade' }
];
let nextId = 1;
const tx = (
	accountId: number,
	date: string,
	euros: number,
	counterpartyIban: string | null = null
): TransferCandidate => ({
	id: nextId++,
	accountId,
	bookingDate: date,
	amountCents: Math.round(euros * 100),
	counterpartyIban
});

describe('transfer matching', () => {
	it('confirms a pair when an IBAN points to the other account', () => {
		const out = tx(1, '2026-03-02', -400, 'BE22222222222222');
		const inn = tx(2, '2026-03-03', 400);
		const [t] = matchTransfers([out, inn], own);
		expect(t).toMatchObject({ outId: out.id, inId: inn.id, status: 'confirmed' });
		expect(t.reason).toContain('KBC → ING');
	});

	it('only suggests a pair without IBAN evidence', () => {
		const out = tx(1, '2026-03-02', -400);
		const inn = tx(3, '2026-03-02', 400);
		expect(matchTransfers([out, inn], own)[0].status).toBe('suggested');
	});

	it('ignores pairs more than 3 days apart, on the same account, or with different amounts', () => {
		expect(matchTransfers([tx(1, '2026-03-01', -50), tx(2, '2026-03-05', 50)], own)).toEqual([]);
		expect(matchTransfers([tx(1, '2026-03-01', -50), tx(1, '2026-03-01', 50)], own)).toEqual([]);
		expect(matchTransfers([tx(1, '2026-03-01', -50), tx(2, '2026-03-01', 49.99)], own)).toEqual([]);
	});

	it('suggests instead of confirms when two incoming rows fit equally', () => {
		const out = tx(1, '2026-03-02', -100);
		const a = tx(2, '2026-03-02', 100);
		const b = tx(3, '2026-03-02', 100);
		const res = matchTransfers([out, a, b], own);
		expect(res).toHaveLength(1);
		expect(res[0].status).toBe('suggested');
		expect(res[0].reason).toContain('several possible matches');
	});

	it('prefers the candidate with IBAN evidence over a closer date', () => {
		const out = tx(1, '2026-03-02', -100, 'BE22222222222222');
		const near = tx(3, '2026-03-02', 100);
		const right = tx(2, '2026-03-04', 100);
		expect(matchTransfers([out, near, right], own)[0]).toMatchObject({
			inId: right.id,
			status: 'confirmed'
		});
	});

	it('recognises one side when the counterparty is an own account that was not imported', () => {
		const out = tx(1, '2026-03-02', -250, 'BE22222222222222');
		expect(matchTransfers([out], own)[0]).toMatchObject({
			outId: out.id,
			inId: null,
			status: 'confirmed'
		});
	});

	it('respects rejected pairs', () => {
		const out = tx(1, '2026-03-02', -400, 'BE22222222222222');
		const inn = tx(2, '2026-03-02', 400);
		const res = matchTransfers([out, inn], own, new Set([`${out.id}:${inn.id}`]));
		// The pair is rejected, but the IBAN still makes the outgoing row a one-sided transfer
		// unless that is rejected too.
		expect(res).toEqual([expect.objectContaining({ outId: out.id, inId: null })]);
		expect(matchTransfers([out, inn], own, new Set([`${out.id}:${inn.id}`, `${out.id}:`]))).toEqual(
			[]
		);
	});

	it('does not treat accounts that are not your own as transfers', () => {
		const res = matchTransfers([tx(9, '2026-03-02', -400), tx(2, '2026-03-02', 400)], own);
		expect(res).toEqual([]);
	});
});

describe('rules', () => {
	const t: RuleSubject = {
		accountId: 1,
		amountCents: -999,
		counterpartyIban: 'NL94DEUT7023221035',
		counterpartyName: 'Spotify AB',
		description: 'Premium subscription',
		transactionType: 'Domiciliëring',
		structuredReference: null
	};
	it('matches when all set conditions match', () => {
		expect(ruleMatches({ counterpartyIban: 'NL94 DEUT 7023 2210 35', direction: 'out' }, t)).toBe(
			true
		);
		expect(ruleMatches({ textContains: 'spotify' }, t)).toBe(true);
		expect(ruleMatches({ transactionType: 'domiciliëring', maxAmountCents: 1000 }, t)).toBe(true);
	});
	it('fails when one condition fails', () => {
		expect(ruleMatches({ textContains: 'spotify', direction: 'in' }, t)).toBe(false);
		expect(ruleMatches({ minAmountCents: 1000 }, t)).toBe(false);
		expect(ruleMatches({ accountId: 2 }, t)).toBe(false);
	});
	it('never matches without conditions', () => {
		expect(ruleMatches({}, t)).toBe(false);
	});
});

describe('transfer matching with IBANs that contradict', () => {
	it('does not pair a payment to a third party with an incoming row elsewhere', () => {
		const out = tx(1, '2026-03-02', -9.99, 'NL94DEUT7023221035');
		const inn = tx(2, '2026-03-02', 9.99);
		expect(matchTransfers([out, inn], own)).toEqual([]);
	});
	it('does not pair with the wrong own account', () => {
		const out = tx(1, '2026-03-02', -50, 'BE22222222222222');
		const wrong = tx(3, '2026-03-02', 50);
		const res = matchTransfers([out, wrong], own);
		expect(res).toEqual([
			expect.objectContaining({ outId: out.id, inId: null, status: 'confirmed' })
		]);
	});
});

describe('transfer matching with account roles and fund trades', () => {
	const scoped = [
		{ id: 1, iban: 'BE11111111111111', name: 'ING', scope: 'personal' as const },
		{ id: 2, iban: 'BE22222222222222', name: 'Hello Bank', scope: 'business' as const },
		{ id: 3, iban: null, name: 'Keytrade', scope: 'personal' as const }
	];
	it('never treats money between a personal and a business account as a transfer', () => {
		const out = tx(1, '2026-03-02', -500, 'BE22222222222222');
		const inn = tx(2, '2026-03-02', 500, 'BE11111111111111');
		expect(matchTransfers([out, inn], scoped)).toEqual([]);
	});
	it('matches the cash for a fund purchase within 5 days', () => {
		const cash = tx(3, '2026-11-19', -100);
		const other = tx(3, '2026-11-19', -42);
		const res = matchTransfers([cash, other], scoped, new Set(), [
			{ date: '2026-11-18', amountCents: 10000, accountId: 9, accountName: 'Keytrade funds' }
		]);
		expect(res).toEqual([
			expect.objectContaining({
				outId: cash.id,
				inId: null,
				outAccountId: 3,
				inAccountId: 9,
				status: 'confirmed'
			})
		]);
		expect(res[0].reason).toContain('fund purchase');
	});
	it('uses each fund trade only once', () => {
		const a = tx(3, '2026-11-19', -100);
		const b = tx(3, '2026-11-20', -100);
		const res = matchTransfers([a, b], scoped, new Set(), [
			{ date: '2026-11-18', amountCents: 10000, accountId: 9, accountName: 'Keytrade funds' }
		]);
		expect(res).toHaveLength(1);
		expect(res[0].outId).toBe(a.id);
	});
});
