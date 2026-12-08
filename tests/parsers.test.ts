import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBankFile, ImportError } from '../src/lib/server/import';
import { checkBalanceChain } from '../src/lib/server/import/banks/kbc';
import {
	decodeFile,
	extractStructuredReference,
	parseAmountCents,
	parseDate
} from '../src/lib/server/import/util';

const fixture = (name: string) =>
	new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const sum = (xs: { amountCents: number }[]) => xs.reduce((s, t) => s + t.amountCents, 0);

describe('amounts', () => {
	it.each([
		['-1000,00', -100000],
		['"-193,00"', NaN],
		['+0,05', 5],
		['1.234,56', 123456],
		['-1.234,5', -123450],
		['12.34', 1234],
		['2177,74', 217774],
		['0,00', 0],
		['€ 1 234,56', 123456]
	])('%s → %d', (input, expected) => {
		if (Number.isNaN(expected)) {
			expect(() => parseAmountCents(input)).toThrow(ImportError);
		} else {
			expect(parseAmountCents(input)).toBe(expected);
		}
	});
});

describe('dates', () => {
	it('parses Belgian dates', () => {
		expect(parseDate('03/12/2026')).toBe('2026-12-03');
		expect(parseDate('1/2/2026')).toBe('2026-02-01');
		expect(parseDate('2026-02-28')).toBe('2026-02-28');
	});
	it('rejects impossible dates', () => {
		expect(() => parseDate('31/02/2026')).toThrow(ImportError);
		expect(() => parseDate('2026/0012/0004')).toThrow(ImportError);
	});
});

describe('structured reference', () => {
	it('reads +++…+++ and bare 12 digits with a valid check digit', () => {
		expect(extractStructuredReference('+++090/9337/55493+++')).toBe('090933755493');
		expect(extractStructuredReference('090933755493')).toBe('090933755493');
		expect(extractStructuredReference('090933755400')).toBeNull();
		expect(extractStructuredReference('free text')).toBeNull();
	});
});

describe('decoding', () => {
	it('strips the BOM', () => {
		expect(decodeFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe('A');
	});
	it('falls back to Windows-1252', () => {
		// "Domicili\xEBring" in Windows-1252
		const bytes = new Uint8Array([...Buffer.from('Domicili'), 0xeb, ...Buffer.from('ring')]);
		expect(decodeFile(bytes)).toBe('Domiciliëring');
	});
});

describe('ING', () => {
	const r = parseBankFile(fixture('ing.csv'));
	it('is detected', () => expect(r.bank).toBe('ing'));
	it('skips the 0,00 information lines', () => {
		expect(r.transactions).toHaveLength(121);
		expect(r.skipped).toHaveLength(2);
		expect(r.skipped[0].rowNumber).toBe(2);
	});
	it('reads amounts and dates', () => {
		expect(sum(r.transactions)).toBe(-187921);
		expect(r.transactions[0]).toMatchObject({
			bookingDate: '2026-01-01',
			valueDate: '2026-01-01',
			amountCents: -190,
			currency: 'EUR'
		});
		// value date long before the booking date stays as-is
		expect(r.transactions.find((t) => t.rowNumber === 49)?.valueDate).toBe('2025-04-30');
	});
});

describe('KBC', () => {
	const r = parseBankFile(fixture('kbc.csv'));
	it('is detected', () => expect(r.bank).toBe('kbc'));
	it('reads all rows, value date from "Valuta", balance from "Saldo"', () => {
		expect(r.transactions).toHaveLength(147);
		expect(sum(r.transactions)).toBe(-11000);
		expect(r.transactions[0]).toMatchObject({
			bookingDate: '2025-12-14',
			valueDate: '2025-12-15',
			amountCents: -19300,
			currency: 'EUR',
			balanceAfterCents: 1700
		});
		expect(r.transactions[2].counterpartyBic).toBe('KREDBEBBXXX');
	});
	it('has an unbroken balance chain', () => expect(r.warnings).toEqual([]));
	it('warns when a row is missing', () => {
		const withGap = [...r.transactions.slice(0, 10), ...r.transactions.slice(11)];
		const warnings = checkBalanceChain(withGap);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('line 13');
	});
	it('accepts newest-first order', () => {
		expect(checkBalanceChain([...r.transactions].reverse())).toEqual([]);
	});
});

describe('KBC with ; delimiter (real layout)', () => {
	const r = parseBankFile(fixture('kbc-semicolon.csv'));
	it('is detected', () => expect(r.bank).toBe('kbc'));
	it('reads account, counterparty and free text', () => {
		expect(r.transactions).toHaveLength(147);
		expect(sum(r.transactions)).toBe(-11000);
		expect(r.warnings).toEqual([]);
		expect(r.transactions[2]).toMatchObject({
			accountIban: 'BE12345678912345',
			counterpartyIban: 'BE72735063634816',
			counterpartyBic: 'KREDBEBBXXX',
			description: 'Gestort geld 275 - 193',
			structuredReference: null,
			amountCents: -8300,
			balanceAfterCents: 20900
		});
		expect(r.transactions.find((t) => t.counterpartyIban?.startsWith('NL'))?.counterpartyIban).toBe(
			'NL94DEUT7023221035'
		);
	});
});

describe('Hello Bank', () => {
	const r = parseBankFile(fixture('hellobank.csv'));
	it('is detected', () => expect(r.bank).toBe('hellobank'));
	it('keeps refused payments as rejected', () => {
		expect(r.transactions).toHaveLength(441);
		const rejected = r.transactions.filter((t) => t.status === 'rejected');
		expect(rejected).toHaveLength(2);
		expect(rejected[0]).toMatchObject({
			bankReference: '2023-00150',
			valueDate: null,
			amountCents: -4428,
			statusReason: 'Onvoldoende saldo'
		});
		expect(sum(r.transactions.filter((t) => t.status === 'booked'))).toBe(25993);
	});
	it('reads the transaction type with accents', () => {
		expect(r.transactions[0]).toMatchObject({
			bookingDate: '2026-12-03',
			amountCents: -2976,
			transactionType: 'Domiciliëring',
			bankReference: '2026-00067'
		});
	});
});

describe('Keytrade', () => {
	const r = parseBankFile(fixture('keytrade.csv'));
	it('is detected', () => expect(r.bank).toBe('keytrade'));
	it('reads signed amounts and has no own IBAN', () => {
		expect(r.transactions).toHaveLength(64);
		expect(sum(r.transactions)).toBe(117500);
		expect(r.transactions[1]).toMatchObject({ amountCents: 5, bankReference: '2026/0012/0003' });
		expect(r.transactions.every((t) => t.accountIban === null)).toBe(true);
	});
});

describe('detection', () => {
	it('rejects unknown files', () => {
		expect(() => parseBankFile(new TextEncoder().encode('a;b;c\n1;2;3'))).toThrow(
			/Unknown file format/
		);
	});
	it('reports unreadable rows with their line number', () => {
		const bad =
			'Extract;Date;Value date;IBAN;Description;Amount;Currency\nX;31/02/2026;;;;-1,00;EUR';
		expect(() => parseBankFile(new TextEncoder().encode(bad))).toThrow(/Line 2: Invalid date/);
	});
});
