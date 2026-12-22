/**
 * The same payment can arrive twice: once from a bank export (CSV/XLSX) and once from the
 * bank sync (phase 4). The two copies have different duplicate keys (export row numbers vs.
 * the PSD2 entry reference), so they are matched on what they share instead:
 * same account, same amount, booking dates at most a few days apart (banks report the
 * booking date a little differently in the two channels) and, when both have one, the same
 * counterparty IBAN.
 *
 * Each row matches at most one row of the other source. Closest dates are paired first, so
 * ten identical payments on ten days pair up day by day.
 */

export interface TwinRow {
	bookingDate: string;
	amountCents: number;
	counterpartyIban: string | null;
}

export const TWIN_MAX_DAYS = 3;

const dayNumber = (d: string) => Date.parse(d + 'T00:00:00Z') / 86_400_000;

/** Returns index of incoming row → id of the existing row it duplicates. */
export function matchTwins<C extends TwinRow & { id: number }>(
	incoming: TwinRow[],
	candidates: C[],
	maxDays = TWIN_MAX_DAYS
): Map<number, number> {
	const pairs: { i: number; id: number; cost: number }[] = [];
	const byAmount = Map.groupBy(candidates, (c) => c.amountCents);
	incoming.forEach((row, i) => {
		for (const c of byAmount.get(row.amountCents) ?? []) {
			const days = Math.abs(dayNumber(c.bookingDate) - dayNumber(row.bookingDate));
			if (days > maxDays) continue;
			const ibanDiffers =
				!!row.counterpartyIban &&
				!!c.counterpartyIban &&
				row.counterpartyIban !== c.counterpartyIban;
			if (ibanDiffers) continue;
			const ibanSame = !!row.counterpartyIban && row.counterpartyIban === c.counterpartyIban;
			pairs.push({ i, id: c.id, cost: days * 2 + (ibanSame ? 0 : 1) });
		}
	});
	pairs.sort((a, b) => a.cost - b.cost || a.i - b.i || a.id - b.id);
	const out = new Map<number, number>();
	const used = new Set<number>();
	for (const p of pairs) {
		if (out.has(p.i) || used.has(p.id)) continue;
		out.set(p.i, p.id);
		used.add(p.id);
	}
	return out;
}
