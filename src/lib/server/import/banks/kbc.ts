import { defineCsvBank } from '../csvParser';
import type { NormalizedTransaction } from '../types';
import {
	emptyToNull,
	extractStructuredReference,
	joinText,
	normalizeIban,
	parseAmountCents,
	parseDate,
	parseOptionalDate
} from '../util';

/**
 * KBC CSV export. Seen with both ";" and "," as delimiter (with "," the amounts are quoted).
 * Careful: "Valuta" is the VALUE DATE here, the currency is "Munt".
 * "Afschriftnummer" is shared by several rows, so it is not used as a unique reference.
 * "Saldo" is the balance after each row and is used to check that no rows are missing.
 */
export const kbcParser = defineCsvBank({
	id: 'kbc',
	delimiters: [';', ','],
	requiredColumns: ['Rekeningnummer', 'Afschriftnummer', 'Datum', 'Valuta', 'Bedrag', 'Saldo'],
	mapRow(r) {
		const saldo = emptyToNull(r['Saldo']);
		return {
			kind: 'transaction',
			transaction: {
				accountIban: normalizeIban(r['Rekeningnummer']),
				bookingDate: parseDate(r['Datum']),
				valueDate: parseOptionalDate(r['Valuta']),
				amountCents: parseAmountCents(r['Bedrag']),
				currency: r['Munt'] || 'EUR',
				counterpartyName: emptyToNull(r['Naam tegenpartij']),
				counterpartyIban: normalizeIban(r['Rekening tegenpartij']),
				counterpartyBic: normalizeIban(r['BIC code tegenpartij']),
				description: joinText(r['Omschrijving'], r['vrije mededeling']),
				structuredReference: extractStructuredReference(
					r['gestructureerde mededeling'],
					r['vrije mededeling']
				),
				transactionType: null,
				bankReference: null,
				status: 'booked',
				statusReason: null,
				balanceAfterCents: saldo ? parseAmountCents(saldo) : null
			}
		};
	},
	validate: checkBalanceChain
});

/**
 * Every row's balance must equal the previous balance plus the amount. A break means rows
 * are missing (or the export is filtered). Works for both oldest-first and newest-first files.
 */
export function checkBalanceChain(transactions: NormalizedTransaction[]): string[] {
	const byAccount = new Map<string, NormalizedTransaction[]>();
	for (const t of transactions) {
		if (t.balanceAfterCents === null) continue;
		const key = t.accountIban ?? '';
		byAccount.set(key, [...(byAccount.get(key) ?? []), t]);
	}

	const warnings: string[] = [];
	for (const [iban, rows] of byAccount) {
		const breaksIn = (list: NormalizedTransaction[]) => {
			const breaks: NormalizedTransaction[] = [];
			for (let i = 1; i < list.length; i++) {
				if (list[i - 1].balanceAfterCents! + list[i].amountCents !== list[i].balanceAfterCents) {
					breaks.push(list[i]);
				}
			}
			return breaks;
		};
		const forward = breaksIn(rows);
		const backward = breaksIn([...rows].reverse());
		const breaks = forward.length <= backward.length ? forward : backward;
		for (const b of breaks.slice(0, 5)) {
			warnings.push(
				`${iban || 'Account'}: the balance on line ${b.rowNumber} (${b.bookingDate}) doesn't follow from the line before it. Rows may be missing from this export.`
			);
		}
		if (breaks.length > 5) warnings.push(`…and ${breaks.length - 5} more balance breaks.`);
	}
	return warnings;
}
