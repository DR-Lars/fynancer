import { ImportError } from './types';
import { excelSerialToIso, readXlsx, type CellValue } from './xlsx';

export interface PortfolioPosition {
	symbol: string;
	name: string;
	type: string | null;
	quantity: string;
	averagePrice: string | null;
	lastPrice: string | null;
	costCents: number | null;
	marketValueCents: number;
}

export interface PortfolioTransaction {
	rowNumber: number;
	symbol: string;
	name: string;
	date: string;
	valueDate: string | null;
	type: string;
	quantity: string;
	price: string | null;
	fxRate: string | null;
	amountCents: number;
}

export interface PortfolioFile {
	snapshotDate: string;
	positions: PortfolioPosition[];
	transactions: PortfolioTransaction[];
}

/** Symbols are text; numeric ones lose leading zeros in Excel, so strip them everywhere. */
export function normaliseSymbol(value: unknown): string {
	return String(value ?? '')
		.trim()
		.replace(/^0+(?=\w)/, '')
		.toUpperCase();
}

const toCents = (v: unknown): number => Math.round(Number(v) * 100);
const toNumericString = (v: unknown): string | null => {
	if (v === null || v === undefined || v === '') return null;
	const n = Number(v);
	if (!Number.isFinite(n)) throw new ImportError(`Invalid number: "${v}"`);
	return String(n);
};
function toIsoDate(v: unknown): string | null {
	if (typeof v === 'number' && v > 20000 && v < 80000) return excelSerialToIso(v);
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	if (typeof v === 'string') {
		const s = v.trim();
		let m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(s);
		if (m) return `${m[3]}-${m[2]}-${m[1]}`;
		m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
		if (m) return `${m[1]}-${m[2]}-${m[3]}`;
	}
	return null;
}

const isFormula = (v: CellValue | undefined) => !!v && typeof v === 'object' && 'formula' in v;

/** Rows of a sheet as objects keyed by the header row. Skips empty and formula-only (total) rows. */
function readSheet(rows: CellValue[][]): { rowNumber: number; values: Record<string, unknown> }[] {
	const header = (rows[0] ?? []).map((h) => String(h ?? '').trim());
	const out: { rowNumber: number; values: Record<string, unknown> }[] = [];
	rows.slice(1).forEach((row, i) => {
		const values: Record<string, unknown> = {};
		let hasPlainValue = false;
		row.forEach((cell, col) => {
			if (!header[col]) return;
			if (isFormula(cell)) return;
			if (cell !== null && cell !== '') hasPlainValue = true;
			values[header[col]] = cell === null ? undefined : cell;
		});
		if (hasPlainValue) out.push({ rowNumber: i + 2, values });
	});
	return out;
}

function workbookSheets(bytes: Uint8Array) {
	const sheets = readXlsx(bytes);
	const positions = sheets.get('Positions');
	const transactions = sheets.get('Transactions');
	return positions && transactions ? { positions, transactions } : null;
}

export async function isKeytradePortfolio(bytes: Uint8Array): Promise<boolean> {
	// Zip files start with "PK".
	if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
	try {
		return workbookSheets(bytes) !== null;
	} catch {
		return false;
	}
}

/**
 * Keytrade "Portfolio" export (.xlsx): sheets Positions, Orders, Cash, Transactions.
 * The snapshot date comes from the file name (20261208_Portfolio_Keytrade.xlsx), or else today.
 */
export async function parseKeytradePortfolio(
	bytes: Uint8Array,
	filename: string
): Promise<PortfolioFile> {
	const sheets = workbookSheets(bytes);
	if (!sheets) {
		throw new ImportError(
			'This is not a Keytrade portfolio export (sheets "Positions" and "Transactions" are missing).'
		);
	}

	const m = /(?:^|\D)((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:\D|$)/.exec(filename);
	const snapshotDate = m ? `${m[1]}-${m[2]}-${m[3]}` : new Date().toISOString().slice(0, 10);

	const positions: PortfolioPosition[] = readSheet(sheets.positions)
		.filter((r) => r.values['Symbol'] !== undefined && r.values['Name'])
		.map(({ values: v }) => ({
			symbol: normaliseSymbol(v['Symbol']),
			name: String(v['Name']).trim(),
			type: v['Instr. Type'] ? String(v['Instr. Type']) : null,
			quantity: toNumericString(v['Qty']) ?? '0',
			averagePrice: toNumericString(v['APP']),
			lastPrice: toNumericString(v['Last Price']),
			costCents:
				v['Initial Value (pref. currency)'] !== undefined
					? toCents(v['Initial Value (pref. currency)'])
					: v['Initial Value'] !== undefined
						? toCents(v['Initial Value'])
						: null,
			marketValueCents: toCents(v['Market Value'])
		}));

	const transactions: PortfolioTransaction[] = readSheet(sheets.transactions)
		.filter((r) => r.values['Name'] && r.values['Date'])
		.map(({ rowNumber, values: v }) => {
			const name = String(v['Name']).trim();
			// The symbol is the last word of the name: "BlackRock … Euro Mark 0093502762".
			const symbol = normaliseSymbol(name.split(/\s+/).at(-1));
			const date = toIsoDate(v['Date']);
			if (!date) throw new ImportError(`Transactions line ${rowNumber}: invalid date`);
			return {
				rowNumber,
				symbol,
				name: name.replace(/\s+\S+$/, ''),
				date,
				valueDate: toIsoDate(v['Value date']),
				type: String(v['Order type'] ?? 'Unknown'),
				quantity: toNumericString(v['Quantity']) ?? '0',
				price: toNumericString(v['Price']),
				fxRate: toNumericString(v['Change']),
				amountCents: toCents(v['Amount'])
			};
		});

	if (!positions.length && !transactions.length)
		throw new ImportError('The portfolio export is empty.');
	return { snapshotDate, positions, transactions };
}
