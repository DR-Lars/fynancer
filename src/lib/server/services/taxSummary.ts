/**
 * Pure yearly summary per tax tag (no database). See summariseTag().
 */
import { normaliseName } from './recurringDetect';

export interface TaxTagRules {
	ratePct: number | null;
	minPerCounterpartyCents: number | null;
	yearlyCapCents: number | null;
}

export interface TaggedRow {
	transactionId: number;
	bookingDate: string;
	/** What counts for the tag: a payment is positive, a refund negative. */
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	description: string | null;
	accountName: string;
	source: string;
}

export interface CounterpartyTotal {
	key: string;
	label: string;
	iban: string | null;
	totalCents: number;
	/** False when the counterparty got less than the minimum (gifts: €40 per institution). */
	qualifies: boolean;
	rows: TaggedRow[];
}

export interface TagSummary {
	counterparties: CounterpartyTotal[];
	count: number;
	/** Everything tagged. */
	paidCents: number;
	/** What counts: counterparties that reached the minimum, capped at the yearly maximum. */
	eligibleCents: number;
	/** Left out because a counterparty stayed below the minimum. */
	belowMinimumCents: number;
	/** Left out because of the yearly maximum. */
	aboveCapCents: number;
	/** eligible × rate; null when the tag has no rate. */
	reductionCents: number | null;
}

/** Who the money went to: the IBAN, else the cleaned-up name, else the description. */
function counterpartyKey(r: TaggedRow): string {
	if (r.counterpartyIban) return `iban:${r.counterpartyIban}`;
	const name = r.counterpartyName ? normaliseName(r.counterpartyName) : '';
	if (name) return `name:${name}`;
	return `tx:${r.transactionId}`;
}

export function summariseTag(tag: TaxTagRules, rows: TaggedRow[]): TagSummary {
	const groups = new Map<string, CounterpartyTotal>();
	for (const r of [...rows].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate))) {
		const key = counterpartyKey(r);
		let g = groups.get(key);
		if (!g) {
			g = {
				key,
				label:
					r.counterpartyName ??
					r.counterpartyIban ??
					r.description ??
					`No counterparty (${r.accountName})`,
				iban: r.counterpartyIban,
				totalCents: 0,
				qualifies: true,
				rows: []
			};
			groups.set(key, g);
		}
		g.totalCents += r.amountCents;
		g.rows.push(r);
	}

	let paid = 0;
	let qualifying = 0;
	let below = 0;
	for (const g of groups.values()) {
		paid += g.totalCents;
		g.qualifies = g.totalCents > 0 && g.totalCents >= (tag.minPerCounterpartyCents ?? 0);
		if (g.qualifies) qualifying += g.totalCents;
		else if (g.totalCents > 0) below += g.totalCents;
	}
	const eligible =
		tag.yearlyCapCents !== null ? Math.min(qualifying, tag.yearlyCapCents) : qualifying;

	return {
		counterparties: [...groups.values()].sort((a, b) => b.totalCents - a.totalCents),
		count: rows.length,
		paidCents: paid,
		eligibleCents: eligible,
		belowMinimumCents: below,
		aboveCapCents: qualifying - eligible,
		reductionCents: tag.ratePct !== null ? Math.round((eligible * tag.ratePct) / 100) : null
	};
}
