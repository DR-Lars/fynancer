import { describe, expect, it } from 'vitest';
import {
	AUTO_APPLY,
	prepare,
	SUGGEST,
	similarity,
	suggestCategory,
	tokens,
	type Example
} from '../src/lib/server/services/similarity';

const ex = (categoryId: number, euros: number, extra: Partial<Example> = {}) =>
	prepare({
		categoryId,
		amountCents: Math.round(euros * 100),
		counterpartyIban: null,
		counterpartyName: null,
		description: null,
		transactionType: null,
		...extra
	});

describe('tokens', () => {
	it('keeps meaningful words only', () => {
		expect([...tokens('BETALING MET KAART 1234 Colruyt Gent 12/03')]).toEqual(['colruyt', 'gent']);
	});
});

describe('similarity', () => {
	it('is high for the same counterparty IBAN and similar amount', () => {
		const a = ex(0, -45, { counterpartyIban: 'BE01' });
		const b = ex(1, -50, { counterpartyIban: 'BE01' });
		expect(similarity(a, b).score).toBeGreaterThan(0.85);
	});
	it('never matches money in with money out', () => {
		expect(
			similarity(ex(0, -10, { counterpartyIban: 'BE01' }), ex(1, 10, { counterpartyIban: 'BE01' }))
				.score
		).toBe(0);
	});
	it('stays low on amount and type alone', () => {
		const a = ex(0, -5, { transactionType: 'Kaartbetaling' });
		const b = ex(1, -5, { transactionType: 'Kaartbetaling' });
		expect(similarity(a, b).score).toBeLessThan(0.35);
	});
});

describe('suggestCategory', () => {
	const groceries = 1;
	const restaurants = 2;
	const examples = [
		ex(groceries, -62.1, { description: 'Betaling Colruyt Gent' }),
		ex(groceries, -48.3, { description: 'Colruyt Gent Zuid' }),
		ex(restaurants, -38, { description: 'Pizzeria Da Mario Gent' }),
		ex(restaurants, -12, { counterpartyIban: 'BE99', description: 'Frituur' })
	];
	it('suggests from similar text', () => {
		const s = suggestCategory(ex(0, -55, { description: 'COLRUYT GENT' }), examples, (id) =>
			id === 1 ? 'Groceries' : 'Restaurants'
		)!;
		expect(s.categoryId).toBe(groceries);
		expect(s.confidence).toBeGreaterThanOrEqual(SUGGEST);
		expect(s.basis).toContain('Groceries');
	});
	it('applies automatically for the same IBAN', () => {
		const s = suggestCategory(ex(0, -13, { counterpartyIban: 'BE99' }), examples)!;
		expect(s.categoryId).toBe(restaurants);
		expect(s.confidence).toBeGreaterThanOrEqual(AUTO_APPLY);
		expect(s.basis).toContain('same counterparty');
	});
	it('is less sure when your own choices disagree', () => {
		const mixed = [
			ex(1, -20, { counterpartyIban: 'BE77' }),
			ex(2, -20, { counterpartyIban: 'BE77' })
		];
		const s = suggestCategory(ex(0, -20, { counterpartyIban: 'BE77' }), mixed)!;
		expect(s.confidence).toBeLessThan(AUTO_APPLY);
	});
	it('returns nothing when nothing looks alike', () => {
		expect(suggestCategory(ex(0, -20, { description: 'Bol.com order' }), examples)).toBeNull();
	});
});
