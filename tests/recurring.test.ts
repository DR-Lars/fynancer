import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBankFile } from '../src/lib/server/import';
import {
	addInterval,
	detectRecurring,
	type RecurringInput
} from '../src/lib/server/services/recurringDetect';

let id = 1;
const t = (date: string, euros: number, extra: Partial<RecurringInput> = {}): RecurringInput => ({
	id: id++,
	accountId: 1,
	bookingDate: date,
	amountCents: Math.round(euros * 100),
	counterpartyIban: 'BE00SUBSCRIPTION',
	counterpartyName: null,
	transactionType: null,
	categoryId: null,
	...extra
});
const ends = (d: string) => new Map([[1, d]]);

describe('addInterval', () => {
	it('keeps the day of month and clamps to month end', () => {
		expect(addInterval('2026-01-31', 'monthly')).toBe('2026-02-28');
		expect(addInterval('2026-03-15', 'quarterly')).toBe('2026-06-15');
		expect(addInterval('2026-12-01', 'yearly')).toBe('2027-12-01');
		expect(addInterval('2026-12-29', 'weekly')).toBe('2027-01-05');
	});
});

describe('detectRecurring', () => {
	it('gives two amount clusters of one counterparty different keys', () => {
		// Hetzner-like price steps: clusters [20 / 24,9 ×3] and [25,1 ×3] both have a median
		// that rounds to the same amount bucket.
		const rows = [
			t('2024-12-02', -20.0),
			t('2025-01-02', -24.9),
			t('2025-02-02', -24.9),
			t('2025-03-02', -24.9),
			t('2025-04-02', -25.1),
			t('2025-05-02', -25.1),
			t('2025-06-02', -25.1)
		];
		const found = detectRecurring(rows, ends('2025-07-10'));
		const keys = found.map((s) => s.key);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('finds a monthly subscription with a price increase', () => {
		const rows = [
			t('2026-01-20', -9.99),
			t('2026-02-21', -9.99),
			t('2026-03-20', -9.99),
			t('2026-04-22', -10.99)
		];
		const [s] = detectRecurring(rows, ends('2026-04-30'));
		expect(s).toMatchObject({
			interval: 'monthly',
			direction: 'out',
			lastAmountCents: -1099,
			previousAmountCents: -999,
			yearlyCents: -1099 * 12,
			occurrences: 4,
			nextDate: '2026-05-22',
			status: 'active'
		});
	});

	it('marks a series late, then ended, based on the last imported date', () => {
		const rows = [t('2026-01-05', -20), t('2026-02-05', -20), t('2026-03-05', -20)];
		expect(detectRecurring(rows, ends('2026-04-20'))[0].status).toBe('late');
		expect(detectRecurring(rows, ends('2026-06-01'))[0].status).toBe('ended');
	});

	it('finds yearly and quarterly payments', () => {
		const yearly = [
			t('2024-03-01', -120, { counterpartyIban: 'BEYEAR' }),
			t('2025-03-03', -125, { counterpartyIban: 'BEYEAR' })
		];
		const quarterly = ['2026-01-10', '2026-04-10', '2026-07-09', '2026-10-12'].map((d) =>
			t(d, -60, { counterpartyIban: 'BEQUARTER' })
		);
		const found = detectRecurring([...yearly, ...quarterly], ends('2026-10-31'));
		expect(found.map((f) => f.interval).sort()).toEqual(['quarterly', 'yearly']);
	});

	it('ignores irregular payments to the same counterparty', () => {
		const rows = ['2026-01-02', '2026-01-09', '2026-02-27', '2026-03-03', '2026-05-30'].map((d) =>
			t(d, -15)
		);
		expect(detectRecurring(rows, ends('2026-06-01'))).toEqual([]);
	});

	it('keeps two different amounts at the same counterparty apart', () => {
		const a = ['2026-01-01', '2026-02-01', '2026-03-01'].map((d) => t(d, -10));
		const b = ['2026-01-15', '2026-02-15', '2026-03-15'].map((d) => t(d, -50));
		expect(detectRecurring([...a, ...b], ends('2026-03-20'))).toHaveLength(2);
	});

	it('needs an exact amount and one extra occurrence without a counterparty', () => {
		const three = ['2026-01-10', '2026-02-10', '2026-03-10'].map((d) =>
			t(d, -131.25, { counterpartyIban: null })
		);
		expect(detectRecurring(three, ends('2026-03-15'))).toEqual([]);
		const four = [...three, t('2026-04-10', -131.25, { counterpartyIban: null })];
		expect(detectRecurring(four, ends('2026-04-15'))).toHaveLength(1);
	});

	it('skips dismissed series', () => {
		const rows = [t('2026-01-20', -5), t('2026-02-20', -5), t('2026-03-20', -5)];
		const [s] = detectRecurring(rows, ends('2026-03-25'));
		expect(detectRecurring(rows, ends('2026-03-25'), new Set([s.key]))).toEqual([]);
	});

	it('finds the monthly NL payment in the real-layout KBC sample', () => {
		const parsed = parseBankFile(
			new Uint8Array(readFileSync(new URL('./fixtures/kbc-semicolon.csv', import.meta.url)))
		);
		const rows: RecurringInput[] = parsed.transactions.map((p, i) => ({
			id: i + 1,
			accountId: 1,
			bookingDate: p.bookingDate,
			amountCents: p.amountCents,
			counterpartyIban: p.counterpartyIban,
			counterpartyName: p.counterpartyName,
			transactionType: p.transactionType,
			categoryId: null
		}));
		const found = detectRecurring(rows, ends('2026-12-03'));
		const nl = found.find((f) => f.counterpartyIban === 'NL94DEUT7023221035');
		expect(nl).toMatchObject({
			interval: 'monthly',
			occurrences: 8,
			lastAmountCents: -999,
			nextDate: '2026-12-20',
			status: 'active'
		});
	});
});

describe('detectRecurring with transfers', () => {
	it('keeps a monthly transfer apart from payments to the same IBAN', () => {
		const transfers = ['2026-01-01', '2026-02-01', '2026-03-01'].map((d) =>
			t(d, -250, { counterpartyIban: 'BEOWN', isTransfer: true })
		);
		const payments = ['2026-01-15', '2026-02-15', '2026-03-15'].map((d) =>
			t(d, -240, { counterpartyIban: 'BEOWN' })
		);
		const found = detectRecurring([...transfers, ...payments], ends('2026-03-20'));
		expect(found).toHaveLength(2);
		expect(found.find((f) => f.isTransfer)?.lastAmountCents).toBe(-25000);
	});
});
