import { describe, expect, it } from 'vitest';
import {
	balanceOf,
	ledger,
	repaymentSuggestions,
	shareOf,
	type LedgerEntry
} from '../src/lib/server/services/sharedLedger';

describe('shareOf', () => {
	it('is what they owe you for a payment, and what you owe them for a refund', () => {
		expect(shareOf(-10000, { percent: 50 })).toBe(5000);
		expect(shareOf(-3333, { percent: 33 })).toBe(1100);
		expect(shareOf(-10000, { fixedCents: 2500 })).toBe(2500);
		expect(shareOf(-10000, { fixedCents: 20000 })).toBe(10000);
		expect(shareOf(6000, { percent: 50 })).toBe(-3000);
	});
});

describe('ledger', () => {
	const e = (kind: LedgerEntry['kind'], id: number, date: string, euros: number): LedgerEntry => ({
		kind,
		id,
		date,
		amountCents: euros * 100,
		transactionId: null,
		description: null
	});
	it('keeps a running balance: costs add, repayments settle', () => {
		const entries = [
			e('settlement', 1, '2026-03-05', 30), // they paid 30 back
			e('cost', 1, '2026-03-01', 50), // dinner, they owe 50
			e('cost', 2, '2026-03-05', -20), // concert they paid, you owe 20
			e('settlement', 2, '2026-04-01', -10) // you paid them 10
		];
		const l = ledger(entries);
		expect(l.map((x) => [x.kind, x.balanceCents / 100])).toEqual([
			['cost', 50],
			['cost', 30],
			['settlement', 0],
			['settlement', 10]
		]);
		expect(balanceOf(entries)).toBe(1000);
	});
});

describe('repaymentSuggestions', () => {
	const tx = (
		id: number,
		date: string,
		euros: number,
		iban: string | null,
		name: string | null
	) => ({
		id,
		bookingDate: date,
		amountCents: euros * 100,
		counterpartyIban: iban,
		counterpartyName: name
	});
	const rows = [
		tx(1, '2026-03-10', 25, 'BE01', 'Tom Peeters'),
		tx(2, '2026-03-11', -25, 'BE01', 'Tom Peeters'), // wrong direction
		tx(3, '2026-03-12', 80, 'BE01', 'Tom Peeters'), // more than open
		tx(4, '2026-03-13', 25, 'BE02', 'Someone else'),
		tx(5, '2026-01-01', 25, 'BE01', 'Tom Peeters'), // before the first shared cost
		tx(6, '2026-03-14', 50, null, 'PEETERS TOM 12')
	];
	it('matches by IBAN, direction and open amount', () => {
		const s = repaymentSuggestions({ name: 'Tom', iban: 'BE01' }, 5000, rows, '2026-03-01');
		expect(s.map((x) => x.id)).toEqual([1]);
	});
	it('matches by name without an IBAN', () => {
		const s = repaymentSuggestions({ name: 'Peeters', iban: null }, 5000, rows, '2026-03-01');
		expect(s.map((x) => x.id)).toEqual([6, 1]);
	});
	it('suggests money out when you owe them, and nothing when settled', () => {
		expect(
			repaymentSuggestions({ name: 'Tom', iban: 'BE01' }, -3000, rows).map((x) => x.id)
		).toEqual([2]);
		expect(repaymentSuggestions({ name: 'Tom', iban: 'BE01' }, 0, rows)).toEqual([]);
	});
});
