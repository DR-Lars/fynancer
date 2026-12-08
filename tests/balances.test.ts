import { describe, expect, it } from 'vitest';
import { balanceOn } from '../src/lib/server/services/balances';
import { expandSeries } from '../src/lib/server/services/forecast';

describe('balanceOn', () => {
	const daily: [string, number][] = [
		['2026-01-05', -1000],
		['2026-01-10', 5000],
		['2026-01-20', -2000]
	];
	const anchor = { date: '2026-01-10', cents: 10000 };
	it('walks forward and backward from the known balance', () => {
		expect(balanceOn('2026-01-10', anchor, daily)).toBe(10000);
		expect(balanceOn('2026-01-31', anchor, daily)).toBe(8000);
		expect(balanceOn('2026-01-09', anchor, daily)).toBe(5000);
		expect(balanceOn('2026-01-01', anchor, daily)).toBe(6000);
	});
});

describe('expandSeries', () => {
	it('repeats active series until the horizon and pulls late ones to the first day', () => {
		const items = expandSeries(
			[
				{ nextDate: '2026-12-20', interval: 'monthly', lastAmountCents: -999, status: 'active' },
				{ nextDate: '2026-11-30', interval: 'monthly', lastAmountCents: 5000, status: 'late' },
				{ nextDate: '2026-12-10', interval: 'monthly', lastAmountCents: -100, status: 'ended' }
			],
			'2026-12-06',
			'2027-02-28'
		);
		expect(items.map((i) => [i.date, i.amountCents, i.late])).toEqual([
			['2026-12-07', 5000, true],
			['2026-12-20', -999, false],
			['2026-12-30', 5000, false],
			['2027-01-20', -999, false],
			['2027-01-30', 5000, false],
			['2027-02-20', -999, false],
			['2027-02-28', 5000, false]
		]);
	});
});
