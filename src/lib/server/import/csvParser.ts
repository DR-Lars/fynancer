import { firstLine, readCsv } from './util';
import {
	ImportError,
	type BankId,
	type BankParser,
	type NormalizedTransaction,
	type ParseResult
} from './types';

type RowResult =
	| { kind: 'transaction'; transaction: Omit<NormalizedTransaction, 'rowNumber' | 'raw'> }
	| { kind: 'skip'; reason: string };

interface CsvBankDefinition {
	id: BankId;
	/** Accepted delimiters; the one that makes the header match is used. */
	delimiters: string[];
	/** Columns that must all be present in the header (case-insensitive). */
	requiredColumns: string[];
	mapRow(row: Record<string, string>): RowResult;
	/** Optional checks over the whole file (e.g. balance chain). */
	validate?(transactions: NormalizedTransaction[]): string[];
}

function headerColumns(headerLine: string, delimiter: string): string[] {
	return headerLine.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, '').toLowerCase());
}

export function defineCsvBank(def: CsvBankDefinition): BankParser {
	const required = def.requiredColumns.map((c) => c.toLowerCase());
	const delimiterFor = (headerLine: string) =>
		def.delimiters.find((d) => {
			const cols = headerColumns(headerLine.replace(/^\uFEFF/, ''), d);
			return required.every((c) => cols.includes(c));
		});
	return {
		id: def.id,
		matches(headerLine) {
			return delimiterFor(headerLine) !== undefined;
		},
		parse(text): ParseResult {
			const delimiter = delimiterFor(firstLine(text));
			if (!delimiter) throw new ImportError(`This is not a ${def.id} export.`);
			const rows = readCsv(text, delimiter);
			const result: ParseResult = { bank: def.id, transactions: [], skipped: [], warnings: [] };
			const errors: string[] = [];

			rows.forEach((raw, i) => {
				const rowNumber = i + 2;
				try {
					const mapped = def.mapRow(raw);
					if (mapped.kind === 'skip') {
						result.skipped.push({ rowNumber, reason: mapped.reason, raw });
					} else {
						result.transactions.push({ ...mapped.transaction, rowNumber, raw });
					}
				} catch (e) {
					if (!(e instanceof ImportError)) throw e;
					errors.push(`Line ${rowNumber}: ${e.message}`);
				}
			});

			if (errors.length) {
				const shown = errors.slice(0, 10).join('\n');
				const more = errors.length > 10 ? `\n…and ${errors.length - 10} more` : '';
				throw new ImportError(`${errors.length} row(s) could not be read:\n${shown}${more}`);
			}
			if (def.validate) result.warnings.push(...def.validate(result.transactions));
			return result;
		}
	};
}
