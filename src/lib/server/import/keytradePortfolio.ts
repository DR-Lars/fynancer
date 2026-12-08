import ExcelJS from 'exceljs';
import { ImportError } from './types';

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
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	if (typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(v)) {
		const [d, m, y] = v.split('/');
		return `${y}-${m}-${d}`;
	}
	return null;
}

/** Reads a sheet into objects keyed by the header row. Skips formula-only total rows. */
function readSheet(
	sheet: ExcelJS.Worksheet
): { rowNumber: number; values: Record<string, unknown> }[] {
	const header = (sheet.getRow(1).values as unknown[]).map((h) => String(h ?? '').trim());
	const out: { rowNumber: number; values: Record<string, unknown> }[] = [];
	sheet.eachRow((row, rowNumber) => {
		if (rowNumber === 1) return;
		const values: Record<string, unknown> = {};
		let hasPlainValue = false;
		(row.values as unknown[]).forEach((cell, i) => {
			if (!header[i]) return;
			const isFormula = !!cell && typeof cell === 'object' && 'formula' in (cell as object);
			if (!isFormula && cell !== null && cell !== undefined && cell !== '') hasPlainValue = true;
			values[header[i]] = isFormula ? undefined : cell;
		});
		if (hasPlainValue) out.push({ rowNumber, values });
	});
	return out;
}

export async function isKeytradePortfolio(bytes: Uint8Array): Promise<boolean> {
	try {
		const wb = new ExcelJS.Workbook();
		await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
		return !!wb.getWorksheet('Positions') && !!wb.getWorksheet('Transactions');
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
	const wb = new ExcelJS.Workbook();
	try {
		await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
	} catch {
		throw new ImportError('The file could not be read as an Excel workbook.');
	}
	const positionsSheet = wb.getWorksheet('Positions');
	const transactionsSheet = wb.getWorksheet('Transactions');
	if (!positionsSheet || !transactionsSheet) {
		throw new ImportError(
			'This is not a Keytrade portfolio export (sheets "Positions" and "Transactions" are missing).'
		);
	}

	const m = /(\d{4})(\d{2})(\d{2})/.exec(filename);
	const snapshotDate = m ? `${m[1]}-${m[2]}-${m[3]}` : new Date().toISOString().slice(0, 10);

	const positions: PortfolioPosition[] = readSheet(positionsSheet)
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

	const transactions: PortfolioTransaction[] = readSheet(transactionsSheet)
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
