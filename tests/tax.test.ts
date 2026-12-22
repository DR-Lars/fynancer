import { describe, expect, it } from 'vitest';
import { summariseTag, type TaggedRow } from '../src/lib/server/services/taxSummary';

let id = 1;
const row = (date: string, euros: number, extra: Partial<TaggedRow> = {}): TaggedRow => ({
	transactionId: id++,
	bookingDate: date,
	amountCents: Math.round(euros * 100),
	counterpartyIban: null,
	counterpartyName: 'Charity',
	description: null,
	accountName: 'ING',
	source: 'manual',
	...extra
});
const gifts = { ratePct: 30, minPerCounterpartyCents: 4000, yearlyCapCents: null };

describe('summariseTag', () => {
	it('counts gifts per institution and drops those below €40 in the year', () => {
		const s = summariseTag(gifts, [
			row('2026-01-10', 25, { counterpartyIban: 'BE01' }),
			row('2026-06-10', 25, { counterpartyIban: 'BE01' }), // 50 in total: counts
			row('2026-03-01', 30, { counterpartyName: 'Small Club vzw' }), // 30: below €40
			row('2026-04-01', 100, { counterpartyName: 'ARTSEN ZONDER GRENZEN 1234' }),
			row('2026-05-01', -10, { counterpartyName: 'Artsen zonder grenzen' }) // refund, same name
		]);
		expect(s.count).toBe(5);
		expect(s.paidCents).toBe(17000);
		expect(s.belowMinimumCents).toBe(3000);
		expect(s.eligibleCents).toBe(5000 + 9000);
		expect(s.reductionCents).toBe(4200);
		expect(s.counterparties.map((c) => [c.totalCents, c.qualifies])).toEqual([
			[9000, true],
			[5000, true],
			[3000, false]
		]);
	});

	it('caps at the yearly maximum and gives no estimate without a rate', () => {
		const s = summariseTag(
			{ ratePct: null, minPerCounterpartyCents: null, yearlyCapCents: 10000 },
			[
				row('2026-01-01', 80, { counterpartyIban: 'BE01' }),
				row('2026-02-01', 70, { counterpartyIban: 'BE02' })
			]
		);
		expect(s.eligibleCents).toBe(10000);
		expect(s.aboveCapCents).toBe(5000);
		expect(s.reductionCents).toBeNull();
	});

	it('is empty without rows', () => {
		expect(summariseTag(gifts, [])).toMatchObject({
			count: 0,
			eligibleCents: 0,
			reductionCents: 0
		});
	});
});
