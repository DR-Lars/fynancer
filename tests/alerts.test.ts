import { describe, expect, it } from 'vitest';
import {
	balanceBreaks,
	detectAlerts,
	type AlertSeries,
	type AlertTransaction
} from '../src/lib/server/services/alertsDetect';

let id = 1;
const t = (
	date: string,
	euros: number,
	extra: Partial<AlertTransaction> = {}
): AlertTransaction => ({
	id: id++,
	accountId: 1,
	accountName: 'ING',
	bookingDate: date,
	amountCents: Math.round(euros * 100),
	counterpartyIban: null,
	counterpartyName: 'Shop',
	description: null,
	transactionType: null,
	status: 'booked',
	statusReason: null,
	balanceAfterCents: null,
	isTransfer: false,
	...extra
});
const types = (a: { type: string }[]) => a.map((x) => x.type);

describe('detectAlerts', () => {
	it('flags an amount far above the usual for a counterparty', () => {
		const rows = [
			t('2026-01-05', -40, { counterpartyName: 'Electrabel' }),
			t('2026-02-05', -42, { counterpartyName: 'Electrabel' }),
			t('2026-03-05', -41, { counterpartyName: 'Electrabel' }),
			t('2026-04-05', -180, { counterpartyName: 'ELECTRABEL 123' })
		];
		const found = detectAlerts(rows, [], '2026-04-10');
		expect(types(found)).toEqual(['large_amount']);
		expect(found[0].title).toContain('usually');
		expect(found[0].transactionId).toBe(rows[3].id);
	});

	it('ignores a large amount that is only a little more in euros', () => {
		const rows = ['01', '02', '03'].map((m) => t(`2026-${m}-05`, -5));
		rows.push(t('2026-04-05', -20));
		expect(detectAlerts(rows, [], '2026-04-10')).toEqual([]);
	});

	it('flags a large first payment to a new counterparty, after the first 60 days', () => {
		const rows = [
			t('2026-01-01', -10, { counterpartyName: 'Bakker' }),
			t('2026-01-10', -900, { counterpartyName: 'Garage early' }),
			t('2026-04-01', -900, { counterpartyName: 'Garage Peeters' }),
			t('2026-04-08', -900, { counterpartyName: 'Garage Peeters' })
		];
		const found = detectAlerts(rows, [], '2026-04-10', {
			lookbackDays: 365,
			largeMultiplier: 3,
			largeMinExtraCents: 5000,
			newCounterpartyMinCents: 25000,
			duplicateDays: 3,
			duplicateMinCents: 1000,
			priceUpMinPct: 3
		});
		const fresh = found.filter((a) => a.type === 'new_counterparty');
		expect(fresh.map((a) => a.transactionId)).toEqual([rows[2].id]);
	});

	it('flags the same amount to the same counterparty within a few days', () => {
		const rows = [
			t('2026-04-01', -59.99, { counterpartyIban: 'BE01' }),
			t('2026-04-03', -59.99, { counterpartyIban: 'BE01' }),
			t('2026-04-03', -3.5, { counterpartyIban: 'BE02' }),
			t('2026-04-03', -3.5, { counterpartyIban: 'BE02' })
		];
		const found = detectAlerts(rows, [], '2026-04-10');
		expect(types(found)).toEqual(['duplicate']);
		expect(found[0].transactionId).toBe(rows[1].id);
	});

	it('never treats transfers between own accounts as payments', () => {
		const rows = [
			t('2026-04-01', -500, { counterpartyIban: 'BE99', isTransfer: true }),
			t('2026-04-02', -5, { counterpartyIban: 'BE99', isTransfer: true })
		];
		expect(detectAlerts(rows, [], '2026-04-10')).toEqual([]);
	});

	it('flags refused payments', () => {
		const rows = [t('2026-04-01', -25, { status: 'rejected', statusReason: 'Onvoldoende saldo' })];
		const found = detectAlerts(rows, [], '2026-04-10');
		expect(found[0]).toMatchObject({ type: 'refused', severity: 'critical' });
		expect(found[0].detail).toContain('Onvoldoende saldo');
	});

	it('only looks at the last days of the data', () => {
		const rows = [t('2025-01-01', -25, { status: 'rejected' })];
		expect(detectAlerts(rows, [], '2026-04-10')).toEqual([]);
	});

	it('flags price increases and late recurring items, but not transfers', () => {
		const base: AlertSeries = {
			key: 's1',
			accountId: 1,
			accountName: 'ING',
			direction: 'out',
			label: 'Netflix',
			interval: 'monthly',
			lastAmountCents: -1399,
			previousAmountCents: -1299,
			lastDate: '2026-04-02',
			nextDate: '2026-05-02',
			status: 'active',
			isTransfer: false,
			lastTransactionId: 7
		};
		const series: AlertSeries[] = [
			base,
			{
				...base,
				key: 's2',
				label: 'Salary',
				direction: 'in',
				lastAmountCents: 250000,
				previousAmountCents: null,
				status: 'late'
			},
			{ ...base, key: 's3', label: 'To KBC', isTransfer: true, status: 'late' }
		];
		const found = detectAlerts([], series, '2026-05-20');
		expect(found.map((a) => [a.type, a.key])).toEqual([
			['late', 'late:s2:2026-05-02'],
			['price_up', 'price_up:s1:2026-04-02']
		]);
		expect(found.find((a) => a.type === 'late')!.severity).toBe('warning');
	});
});

describe('balanceBreaks', () => {
	it('follows the chain in any order and reports a gap', () => {
		const rows = [
			t('2026-04-01', -10, { balanceAfterCents: 9000 }),
			// same day, listed in the wrong order: 9000 → 8500 → 8000 → 7500
			t('2026-04-02', -5, { balanceAfterCents: 8000 }),
			t('2026-04-02', -5, { balanceAfterCents: 8500 }),
			t('2026-04-02', -5, { balanceAfterCents: 7500 }),
			// rows missing: 7500 → 5020 → 5000
			t('2026-04-10', -20, { balanceAfterCents: 5000 })
		];
		const breaks = balanceBreaks(rows);
		expect(breaks.map((b) => b.balanceAfterCents)).toEqual([5000]);
	});

	it('finds no break in an unbroken chain', () => {
		const rows = [
			t('2026-04-01', 1, { balanceAfterCents: 10100 }),
			t('2026-04-02', -1, { balanceAfterCents: 10000 }),
			t('2026-04-03', -0.5, { balanceAfterCents: 9950 })
		];
		expect(balanceBreaks(rows)).toEqual([]);
	});
});
