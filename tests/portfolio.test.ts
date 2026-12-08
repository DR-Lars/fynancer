import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	isKeytradePortfolio,
	normaliseSymbol,
	parseKeytradePortfolio
} from '../src/lib/server/import/keytradePortfolio';

const bytes = new Uint8Array(
	readFileSync(new URL('./fixtures/20261208_Portfolio_Keytrade.xlsx', import.meta.url))
);

describe('Keytrade portfolio export', () => {
	it('is recognised; a CSV is not', async () => {
		expect(await isKeytradePortfolio(bytes)).toBe(true);
		expect(await isKeytradePortfolio(new TextEncoder().encode('a;b'))).toBe(false);
	});

	it('normalises symbols', () => {
		expect(normaliseSymbol(93502762)).toBe('93502762');
		expect(normaliseSymbol('0093502762')).toBe('93502762');
		expect(normaliseSymbol('S79732001')).toBe('S79732001');
	});

	it('reads positions without the total row, and the snapshot date from the file name', async () => {
		const p = await parseKeytradePortfolio(bytes, '20261208_Portfolio_Keytrade.xlsx');
		expect(p.snapshotDate).toBe('2026-12-08');
		expect(p.positions).toHaveLength(6);
		expect(p.positions[0]).toMatchObject({
			symbol: '93502762',
			name: 'Blackrock Global Funds Euro-Markets Fund A2 EUR',
			type: 'Funds',
			marketValueCents: 100001
		});
	});

	it('reads transactions and links them to positions by symbol', async () => {
		const p = await parseKeytradePortfolio(bytes, 'x.xlsx');
		expect(p.transactions).toHaveLength(6);
		const blackrock = p.transactions.find((t) => t.name.startsWith('BlackRock'))!;
		expect(blackrock).toMatchObject({
			symbol: '93502762',
			date: '2026-11-18',
			valueDate: '2026-11-19',
			type: 'Buy',
			amountCents: 10000
		});
		const symbols = new Set(p.positions.map((x) => x.symbol));
		expect(p.transactions.every((t) => symbols.has(t.symbol))).toBe(true);
	});
});
