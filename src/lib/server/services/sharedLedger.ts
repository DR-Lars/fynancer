/**
 * Pure helpers for shared costs (no database): shares, the running balance per person and
 * which bank transactions look like a repayment.
 */
import { normaliseName } from './recurringDetect';

/**
 * What a person owes you for their part of a transaction: positive when you paid (money
 * out), negative when you received money that is partly theirs (e.g. a shared refund).
 * Their part is either a percentage of the transaction or a fixed amount (positive cents).
 */
export function shareOf(
	transactionCents: number,
	part: { percent: number } | { fixedCents: number }
): number {
	const total = Math.abs(transactionCents);
	const theirs =
		'percent' in part ? Math.round((total * part.percent) / 100) : Math.min(part.fixedCents, total);
	return transactionCents < 0 ? theirs : -theirs;
}

export interface LedgerEntry {
	kind: 'cost' | 'settlement';
	id: number;
	date: string;
	/** cost: what they owe you (+) or you owe them (−). settlement: they paid you (+) or you paid them (−). */
	amountCents: number;
	transactionId: number | null;
	description: string | null;
	totalCents?: number | null;
	percent?: number | null;
	categoryName?: string | null;
}

/** Oldest first, with the balance after each entry: positive = they owe you. */
export function ledger(entries: LedgerEntry[]) {
	let balance = 0;
	return [...entries]
		.sort(
			(a, b) =>
				a.date.localeCompare(b.date) ||
				(a.kind === b.kind ? a.id - b.id : a.kind === 'cost' ? -1 : 1)
		)
		.map((e) => {
			balance += e.kind === 'cost' ? e.amountCents : -e.amountCents;
			return { ...e, balanceCents: balance };
		});
}

export function balanceOf(entries: LedgerEntry[]): number {
	return entries.reduce((s, e) => s + (e.kind === 'cost' ? e.amountCents : -e.amountCents), 0);
}

export interface RepaymentCandidate {
	id: number;
	bookingDate: string;
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
}

/**
 * Bank transactions that look like a repayment between you and this person: from or to
 * their IBAN (or with their name as counterparty), in the direction that reduces the
 * balance, and not more than what is open. Newest first.
 */
export function repaymentSuggestions(
	person: { name: string; iban: string | null },
	balanceCents: number,
	candidates: RepaymentCandidate[],
	since?: string
): RepaymentCandidate[] {
	if (balanceCents === 0) return [];
	const name = normaliseName(person.name);
	return candidates
		.filter((t) => {
			if (since && t.bookingDate < since) return false;
			const same = person.iban
				? t.counterpartyIban === person.iban
				: !!name && !!t.counterpartyName && normaliseName(t.counterpartyName).includes(name);
			if (!same) return false;
			// They owe you → money in from them; you owe them → money out to them.
			if (balanceCents > 0 ? t.amountCents <= 0 : t.amountCents >= 0) return false;
			return Math.abs(t.amountCents) <= Math.abs(balanceCents);
		})
		.sort((a, b) => b.bookingDate.localeCompare(a.bookingDate));
}
