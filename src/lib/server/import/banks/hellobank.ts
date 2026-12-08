import { defineCsvBank } from '../csvParser';
import { ImportError } from '../types';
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
 * Hello Bank (BNP Paribas Fortis group) CSV export.
 * Volgnummer;Uitvoeringsdatum;Valutadatum;Bedrag;Valuta rekening;Rekeningnummer;
 * Type verrichting;Tegenpartij;Naam van de tegenpartij;Mededeling;Details;Status;Reden van weigering
 * Newest first. Refused payments (Status = Geweigerd) are kept with status "rejected" so
 * they can raise an alert, but they never count in any total.
 */
export const helloBankParser = defineCsvBank({
	id: 'hellobank',
	delimiters: [';', ','],
	requiredColumns: ['Volgnummer', 'Uitvoeringsdatum', 'Bedrag', 'Valuta rekening', 'Status'],
	mapRow(r) {
		const status = (r['Status'] ?? '').toLowerCase();
		if (status !== 'geaccepteerd' && status !== 'geweigerd') {
			throw new ImportError(`Unknown status "${r['Status']}"`);
		}
		return {
			kind: 'transaction',
			transaction: {
				accountIban: normalizeIban(r['Rekeningnummer']),
				bookingDate: parseDate(r['Uitvoeringsdatum']),
				valueDate: parseOptionalDate(r['Valutadatum']),
				amountCents: parseAmountCents(r['Bedrag']),
				currency: r['Valuta rekening'] || 'EUR',
				counterpartyName: emptyToNull(r['Naam van de tegenpartij']),
				counterpartyIban: normalizeIban(r['Tegenpartij']),
				counterpartyBic: null,
				description: joinText(r['Mededeling'], r['Details']),
				structuredReference: extractStructuredReference(r['Mededeling']),
				transactionType: emptyToNull(r['Type verrichting']),
				bankReference: emptyToNull(r['Volgnummer']),
				status: status === 'geweigerd' ? 'rejected' : 'booked',
				statusReason: emptyToNull(r['Reden van weigering']),
				balanceAfterCents: null
			}
		};
	}
});
