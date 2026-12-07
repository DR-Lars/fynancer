import { createHash } from 'node:crypto';
import type { NormalizedTransaction } from './types';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Computes a stable duplicate-detection key per transaction (unique per account).
 *
 * - Rows with a bank reference (ING entry number, Hello Bank Volgnummer, Keytrade Extract):
 *   reference + date + amount.
 * - Rows without one (KBC): the row's content. Identical rows on the same day (e.g. ten
 *   payments of 10,35) get an occurrence number, so re-importing the same period gives
 *   the same keys and nothing is counted twice.
 *
 * Input must be all transactions of one account from one file, in file order.
 */
export function computeDedupHashes(rows: NormalizedTransaction[]): string[] {
	const seen = new Map<string, number>();
	return rows.map((t) => {
		if (t.bankReference) {
			return 'ref:' + sha([t.bankReference, t.bookingDate, t.amountCents].join('|'));
		}
		const base = [
			t.bookingDate,
			t.valueDate ?? '',
			t.amountCents,
			t.currency,
			t.counterpartyIban ?? '',
			t.description ?? '',
			t.structuredReference ?? '',
			t.balanceAfterCents ?? ''
		].join('|');
		const occurrence = (seen.get(base) ?? 0) + 1;
		seen.set(base, occurrence);
		return 'row:' + sha(`${base}|#${occurrence}`);
	});
}

export function fileHash(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}
