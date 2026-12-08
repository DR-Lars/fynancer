import { defineCsvBank } from '../csvParser';
import {
	emptyToNull,
	extractStructuredReference,
	normalizeIban,
	parseAmountCents,
	parseDate,
	parseOptionalDate
} from '../util';

/**
 * Keytrade Bank current account CSV export.
 * Extract;Date;Value date;IBAN;Description;Amount;Currency
 * Newest first. Amounts carry an explicit sign (+0,05). "IBAN" is the counterparty: the
 * user's own account is not in the file, so it is chosen at import time.
 */
export const keytradeParser = defineCsvBank({
	id: 'keytrade',
	delimiters: [';', ','],
	requiredColumns: ['Extract', 'Date', 'Value date', 'IBAN', 'Amount'],
	mapRow(r) {
		return {
			kind: 'transaction',
			transaction: {
				accountIban: null,
				bookingDate: parseDate(r['Date']),
				valueDate: parseOptionalDate(r['Value date']),
				amountCents: parseAmountCents(r['Amount']),
				currency: r['Currency'] || 'EUR',
				counterpartyName: null,
				counterpartyIban: normalizeIban(r['IBAN']),
				counterpartyBic: null,
				description: emptyToNull(r['Description']),
				structuredReference: extractStructuredReference(r['Description']),
				transactionType: null,
				bankReference: emptyToNull(r['Extract']),
				status: 'booked',
				statusReason: null,
				balanceAfterCents: null
			}
		};
	}
});
