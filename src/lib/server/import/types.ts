export type BankId = 'ing' | 'kbc' | 'hellobank' | 'keytrade';

export const BANK_NAMES: Record<BankId, string> = {
	ing: 'ING',
	kbc: 'KBC',
	hellobank: 'Hello Bank',
	keytrade: 'Keytrade'
};

/** One transaction as read from a bank export, before it touches the database. */
export interface NormalizedTransaction {
	/** 1-based line number in the file (header = line 1). */
	rowNumber: number;
	/** IBAN of the user's own account, if the export contains it. */
	accountIban: string | null;
	/** ISO date (YYYY-MM-DD). */
	bookingDate: string;
	valueDate: string | null;
	amountCents: number;
	currency: string;
	counterpartyName: string | null;
	counterpartyIban: string | null;
	counterpartyBic: string | null;
	description: string | null;
	structuredReference: string | null;
	transactionType: string | null;
	/** The bank's own ID for the row, only when it is unique per account. */
	bankReference: string | null;
	status: 'booked' | 'rejected';
	statusReason: string | null;
	balanceAfterCents: number | null;
	/** The original row, column name → value. */
	raw: Record<string, string>;
}

export interface SkippedRow {
	rowNumber: number;
	reason: string;
	raw: Record<string, string>;
}

export interface ParseResult {
	bank: BankId;
	transactions: NormalizedTransaction[];
	skipped: SkippedRow[];
	warnings: string[];
}

export interface BankParser {
	id: BankId;
	/** True when the header line belongs to this bank's export. */
	matches(headerLine: string): boolean;
	parse(text: string): ParseResult;
}

export class ImportError extends Error {}
