/**
 * Turns Enable Banking (PSD2) transactions into the same NormalizedTransaction the file
 * parsers produce, so synced rows go through the same pipeline. Pure: no database, no network.
 */
import { createHash } from 'node:crypto';
import type { EbBalance, EbTransaction } from '../services/enableBanking';
import { SYNC_HASH_PREFIX } from '../services/ingest';
import { ImportError, type NormalizedTransaction } from './types';
import { emptyToNull, extractStructuredReference, joinText, normalizeIban } from './util';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * "12.34" / "-12.34" / "219.350" (API amounts use a dot, no thousands separator, and some
 * banks send more than two decimals) → cents, rounded half away from zero.
 */
export function apiAmountCents(amount: string): number {
	const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
	if (!m) throw new ImportError(`Invalid amount from the bank: "${amount}"`);
	const frac = (m[3] ?? '').padEnd(3, '0');
	const cents = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
	return m[1] === '-' ? -cents : cents;
}

/** Flattens the API object into the column → value form used for raw rows. */
export function flatten(obj: unknown, prefix = '', out: Record<string, string> = {}) {
	if (obj === null || obj === undefined) return out;
	if (Array.isArray(obj)) {
		if (obj.every((v) => typeof v !== 'object' || v === null)) {
			if (obj.length) out[prefix] = obj.join(' | ');
		} else obj.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
	} else if (typeof obj === 'object') {
		for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
	} else out[prefix] = String(obj);
	return out;
}

export function mapTransaction(t: EbTransaction, rowNumber: number): NormalizedTransaction {
	const abs = Math.abs(apiAmountCents(t.transaction_amount.amount));
	const outgoing = t.credit_debit_indicator === 'DBIT';
	const party = outgoing
		? { name: t.creditor?.name, iban: t.creditor_account?.iban, bic: t.creditor_agent?.bic_fi }
		: { name: t.debtor?.name, iban: t.debtor_account?.iban, bic: t.debtor_agent?.bic_fi };
	const bookingDate = t.booking_date ?? t.value_date ?? t.transaction_date;
	if (!bookingDate) throw new ImportError('A synced transaction has no date.');
	const remittance = (t.remittance_information ?? []).join(' ').replace(/\s+/g, ' ').trim();
	const balance = t.balance_after_transaction;
	return {
		rowNumber,
		accountIban: null,
		bookingDate: bookingDate.slice(0, 10),
		valueDate: t.value_date ? t.value_date.slice(0, 10) : null,
		amountCents: outgoing ? -abs : abs,
		currency: t.transaction_amount.currency,
		counterpartyName: emptyToNull(party.name ?? undefined),
		counterpartyIban: normalizeIban(party.iban ?? undefined),
		counterpartyBic: emptyToNull(party.bic ?? undefined),
		description: joinText(remittance, t.note ?? undefined),
		structuredReference: extractStructuredReference(remittance),
		transactionType: emptyToNull(t.bank_transaction_code?.description ?? undefined),
		bankReference: emptyToNull(t.entry_reference ?? t.transaction_id ?? undefined),
		status: 'booked',
		statusReason: null,
		balanceAfterCents: balance ? apiAmountCents(balance.amount) : null,
		raw: flatten(t)
	};
}

/**
 * Duplicate keys for synced rows of one account, like computeDedupHashes but with their own
 * prefix: the bank's entry reference when there is one, else the row content with an
 * occurrence number.
 */
export function syncDedupHashes(rows: NormalizedTransaction[]): string[] {
	const seen = new Map<string, number>();
	return rows.map((t) => {
		if (t.bankReference) {
			return SYNC_HASH_PREFIX + sha(['ref', t.bankReference, t.amountCents].join('|'));
		}
		const base = [
			t.bookingDate,
			t.valueDate ?? '',
			t.amountCents,
			t.counterpartyIban ?? '',
			t.description ?? ''
		].join('|');
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return SYNC_HASH_PREFIX + sha(`row|${base}|#${n}`);
	});
}

const BALANCE_PREFERENCE = ['CLBD', 'ITBD', 'XPCD', 'OPBD', 'ITAV', 'CLAV', 'OPAV', 'OTHR'];
const rank = (type: string) => {
	const i = BALANCE_PREFERENCE.indexOf(type);
	return i < 0 ? 99 : i;
};

/** The booked balance of the account, when the bank reports one. */
export function pickBalance(balances: EbBalance[], today: string) {
	const sorted = [...balances].sort((a, b) => rank(a.balance_type) - rank(b.balance_type));
	const b = sorted.find((x) => x.balance_amount?.amount !== undefined);
	if (!b) return null;
	return {
		date: (b.reference_date ?? today).slice(0, 10),
		cents: apiAmountCents(b.balance_amount.amount),
		type: b.balance_type
	};
}

/** Our bank id for an Enable Banking bank name. */
export function bankIdFor(aspspName: string): string {
	if (/^ing\b/i.test(aspspName)) return 'ing';
	if (/kbc/i.test(aspspName)) return 'kbc';
	if (/hello\s*bank/i.test(aspspName)) return 'hellobank';
	if (/keytrade/i.test(aspspName)) return 'keytrade';
	return aspspName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
