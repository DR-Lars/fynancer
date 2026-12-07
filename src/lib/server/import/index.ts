import { ingParser } from './banks/ing';
import { kbcParser } from './banks/kbc';
import { helloBankParser } from './banks/hellobank';
import { keytradeParser } from './banks/keytrade';
import { decodeFile, firstLine } from './util';
import { ImportError, type BankParser, type ParseResult } from './types';

export const parsers: BankParser[] = [ingParser, kbcParser, helloBankParser, keytradeParser];

export function detectParser(text: string): BankParser {
	const header = firstLine(text);
	const found = parsers.find((p) => p.matches(header));
	if (!found) {
		throw new ImportError(
			'Unknown file format. Supported: ING, KBC, Hello Bank and Keytrade CSV exports.'
		);
	}
	return found;
}

/** Decodes, detects the bank and parses. Pure: no database access. */
export function parseBankFile(bytes: Uint8Array): ParseResult {
	const text = decodeFile(bytes);
	if (!text.trim()) throw new ImportError('The file is empty.');
	return detectParser(text).parse(text);
}

export * from './types';
