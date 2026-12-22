import { describe, expect, it } from 'vitest';
import { matchScore, sniffMime, suggestMatches } from '../src/lib/server/services/documentMatch';

const bytes = (...parts: (string | number[])[]) =>
	new Uint8Array(
		parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p))
	);

describe('sniffMime', () => {
	it('recognises PDF and images from their first bytes', () => {
		expect(sniffMime(bytes('%PDF-1.7\n%âãÏÓ'))).toBe('application/pdf');
		expect(sniffMime(bytes([0xff, 0xd8, 0xff, 0xe0], 'xxxxxxxxxx'))).toBe('image/jpeg');
		expect(sniffMime(bytes([0x89], 'PNG', [13, 10, 26, 10], 'xxxx'))).toBe('image/png');
		expect(sniffMime(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '))).toBe('image/webp');
		expect(sniffMime(bytes([0, 0, 0, 24], 'ftypheic', 'xxxx'))).toBe('image/heic');
	});
	it('refuses anything else, whatever the name says', () => {
		expect(sniffMime(bytes('<html><script>alert(1)</script>'))).toBeNull();
		expect(sniffMime(bytes('PK', [3, 4], 'xxxxxxxxxx'))).toBeNull();
		expect(sniffMime(bytes('%PDF'))).toBeNull();
	});
});

describe('matching a document to a transaction', () => {
	const tx = (id: number, date: string, euros: number, name: string | null = null) => ({
		id,
		bookingDate: date,
		amountCents: Math.round(euros * 100),
		counterpartyName: name,
		description: null
	});
	const doc = { amountCents: 4999, docDate: '2026-03-10', merchant: 'Coolblue' };

	it('prefers the exact amount, close in time, with the shop name', () => {
		const s = suggestMatches(doc, [
			tx(1, '2026-03-12', -49.99, 'COOLBLUE BELGIE NV'),
			tx(2, '2026-03-11', -49.99, 'Colruyt'),
			tx(3, '2026-03-30', -49.99, null),
			tx(4, '2026-03-10', -51.5, 'Coolblue'),
			tx(5, '2026-03-10', 49.99, 'Coolblue'), // money in: not a payment
			tx(6, '2026-06-10', -49.99, 'Coolblue') // too far
		]);
		expect(s.map((x) => x.id)).toEqual([1, 2, 3]);
		expect(s[0].score).toBe(1);
	});

	it('allows small differences (tip, rounding) but scores them lower', () => {
		expect(matchScore(doc, tx(1, '2026-03-10', -50.5, 'Coolblue'))).toBeGreaterThan(0.5);
		expect(matchScore(doc, tx(1, '2026-03-10', -50.5, 'Coolblue'))).toBeLessThan(
			matchScore(doc, tx(1, '2026-03-10', -49.99, 'Coolblue'))
		);
	});

	it('matches a refund (negative document amount) to money in', () => {
		expect(matchScore({ ...doc, amountCents: -4999 }, tx(1, '2026-03-12', 49.99))).toBeGreaterThan(
			0.5
		);
	});

	it('needs an amount or a date', () => {
		expect(
			suggestMatches({ amountCents: null, docDate: null, merchant: 'x' }, [
				tx(1, '2026-03-12', -1, 'y')
			])
		).toEqual([]);
	});
});
