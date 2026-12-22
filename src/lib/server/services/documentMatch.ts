/**
 * Pure helpers for documents (no database): recognising the file type from its bytes, and
 * finding the bank transaction a receipt or invoice belongs to.
 */
import { normaliseName } from './recurringDetect';

/** Allowed types, recognised from the first bytes (the browser's type isn't trusted). */
export function sniffMime(bytes: Uint8Array): string | null {
	const b = (i: number) => bytes[i];
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
	if (bytes.length < 12) return null;
	if (ascii(0, 5) === '%PDF-') return 'application/pdf';
	if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
	if (b(0) === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
	if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
	if (ascii(4, 8) === 'ftyp') {
		const brand = ascii(8, 12);
		if (['heic', 'heix', 'mif1', 'msf1', 'hevc'].includes(brand)) return 'image/heic';
	}
	return null;
}

export interface DocumentFacts {
	/** Positive = you paid (a receipt or invoice); negative = you received money. */
	amountCents: number | null;
	docDate: string | null;
	merchant: string | null;
}

export interface MatchCandidate {
	id: number;
	bookingDate: string;
	amountCents: number;
	counterpartyName: string | null;
	description: string | null;
}

const DAY = 86_400_000;
const days = (a: string, b: string) =>
	Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY;

function words(s: string | null): Set<string> {
	return new Set(
		normaliseName(s ?? '')
			.split(' ')
			.filter((w) => w.length >= 3)
	);
}

/**
 * Scores how well a transaction fits a document, 0–1. The amount weighs most (exact, or
 * within 2 % for tips and rounding); then how close the dates are (a card payment is often
 * booked a few days later; an invoice is paid within weeks); then shared words between the
 * merchant and the counterparty / description.
 */
export function matchScore(doc: DocumentFacts, t: MatchCandidate): number {
	let amount = 0.5; // unknown amount: neutral
	if (doc.amountCents !== null) {
		const want = -doc.amountCents;
		if (Math.sign(want) !== Math.sign(t.amountCents)) return 0;
		const diff = Math.abs(t.amountCents - want) / Math.abs(want);
		amount = diff === 0 ? 1 : diff <= 0.02 ? 0.75 : 0;
		if (amount === 0) return 0;
	}
	let date = 0.5;
	if (doc.docDate) {
		const d = days(doc.docDate, t.bookingDate);
		if (d > 45) return 0;
		date = d <= 3 ? 1 : d <= 10 ? 0.7 : 0.4;
	}
	let text = 0;
	const m = words(doc.merchant);
	if (m.size) {
		const hay = words(`${t.counterpartyName ?? ''} ${t.description ?? ''}`);
		const shared = [...m].filter((w) => hay.has(w)).length;
		text = shared / m.size;
	}
	if (doc.amountCents === null && !doc.docDate) return text >= 0.5 ? 0.4 * text : 0;
	return Math.round((0.55 * amount + 0.3 * date + 0.15 * text) * 100) / 100;
}

/** The best matching transactions, best first, at least 0.5. */
export function suggestMatches(doc: DocumentFacts, candidates: MatchCandidate[], limit = 5) {
	return candidates
		.map((t) => ({ ...t, score: matchScore(doc, t) }))
		.filter((t) => t.score >= 0.5)
		.sort((a, b) => b.score - a.score || b.bookingDate.localeCompare(a.bookingDate))
		.slice(0, limit);
}
