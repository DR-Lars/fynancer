import { defineCsvBank } from '../csvParser';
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
 * ING Belgium CSV export.
 * Account Number;Account Name;Counterparty account;Entry number;Booking date;Value date;
 * Amount;Currency;Description;Entry Details;Message
 * Oldest first. No balance. Contains 0,00 information lines, which are skipped.
 */
export const ingParser = defineCsvBank({
	id: 'ing',
	delimiters: [';', ','],
	requiredColumns: [
		'Account Number',
		'Counterparty account',
		'Entry number',
		'Booking date',
		'Amount'
	],
	mapRow(r) {
		const amountCents = parseAmountCents(r['Amount']);
		if (amountCents === 0) return { kind: 'skip', reason: 'Amount is 0,00 (information line)' };
		return {
			kind: 'transaction',
			transaction: {
				accountIban: normalizeIban(r['Account Number']),
				bookingDate: parseDate(r['Booking date']),
				valueDate: parseOptionalDate(r['Value date']),
				amountCents,
				currency: r['Currency'] || 'EUR',
				// ING has no separate counterparty name column; it is part of Description.
				counterpartyName: null,
				counterpartyIban: normalizeIban(r['Counterparty account']),
				counterpartyBic: null,
				description: joinText(r['Description'], r['Entry Details'], r['Message']),
				structuredReference: extractStructuredReference(r['Message'], r['Entry Details']),
				transactionType: null,
				bankReference: emptyToNull(r['Entry number']),
				status: 'booked',
				statusReason: null,
				balanceAfterCents: null
			}
		};
	}
});
