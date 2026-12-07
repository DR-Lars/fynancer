import { parse } from 'csv-parse/sync';
import { ImportError } from './types';

/**
 * Decodes an uploaded file. UTF-8 (with or without BOM) is tried first; files that
 * aren't valid UTF-8 are read as Windows-1252, which older Belgian bank exports use.
 */
export function decodeFile(bytes: Uint8Array): string {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = new TextDecoder('windows-1252').decode(bytes);
	}
	return text.replace(/^﻿/, '');
}

export function firstLine(text: string): string {
	const end = text.search(/\r?\n/);
	return end === -1 ? text : text.slice(0, end);
}

/** Parses CSV with a header row into records. Keeps every column as a trimmed string. */
export function readCsv(text: string, delimiter: string): Record<string, string>[] {
	try {
		return parse(text, {
			columns: (header: string[]) => header.map((h) => h.trim()),
			delimiter,
			skip_empty_lines: true,
			relax_column_count: true,
			trim: true,
			bom: true
		}) as Record<string, string>[];
	} catch (e) {
		throw new ImportError(`The file could not be read as CSV: ${(e as Error).message}`);
	}
}

/**
 * Parses a Belgian-formatted amount into integer cents.
 * Accepts "-1.234,56", "1234,5", "+0,05", "-193,00" and plain "12.34".
 */
export function parseAmountCents(input: string): number {
	const s = input.replace(/[\s €]/g, '');
	let normalised: string;
	if (s.includes(',')) {
		normalised = s.replace(/\./g, '').replace(',', '.');
	} else if (/^[+-]?\d+\.\d{1,2}$/.test(s)) {
		normalised = s;
	} else {
		normalised = s.replace(/\./g, '');
	}
	const m = /^([+-])?(\d+)(?:\.(\d{1,2}))?$/.exec(normalised);
	if (!m) throw new ImportError(`Invalid amount: "${input}"`);
	const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
	return m[1] === '-' ? -cents : cents;
}

/** Parses DD/MM/YYYY (also DD-MM-YYYY, DD.MM.YYYY and YYYY-MM-DD) into an ISO date. */
export function parseDate(input: string): string {
	const s = input.trim();
	let y: number, mo: number, d: number;
	let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
	if (m) {
		[d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
	} else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) {
		[y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	} else {
		throw new ImportError(`Invalid date: "${input}"`);
	}
	const date = new Date(Date.UTC(y, mo - 1, d));
	if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
		throw new ImportError(`Invalid date: "${input}"`);
	}
	return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseOptionalDate(input: string | undefined): string | null {
	return input && input.trim() ? parseDate(input) : null;
}

/** Removes spaces and uppercases. Returns null for empty values. */
export function normalizeIban(input: string | undefined): string | null {
	if (!input) return null;
	const s = input.replace(/\s+/g, '').toUpperCase();
	return s.length ? s : null;
}

export function emptyToNull(input: string | undefined): string | null {
	const s = input?.trim();
	return s ? s : null;
}

/**
 * Finds a Belgian structured reference (+++123/4567/89012+++ or ***…***) and returns it
 * as 12 digits, or null.
 */
export function extractStructuredReference(...inputs: (string | undefined)[]): string | null {
	for (const input of inputs) {
		if (!input) continue;
		const m = /(?:\+{3}|\*{3})\s*(\d{3})\s*\/\s*(\d{4})\s*\/\s*(\d{5})\s*(?:\+{3}|\*{3})/.exec(
			input
		);
		if (m) return m[1] + m[2] + m[3];
		const digits = input.trim().replace(/[\s/+*]/g, '');
		if (/^\d{12}$/.test(digits)) {
			const base = Number(digits.slice(0, 10));
			const check = Number(digits.slice(10));
			const expected = base % 97 === 0 ? 97 : base % 97;
			if (check === expected) return digits;
		}
	}
	return null;
}

/** Joins non-empty parts with " · ". */
export function joinText(...parts: (string | undefined | null)[]): string | null {
	const kept = parts.map((p) => p?.trim()).filter((p): p is string => !!p);
	return kept.length ? kept.join(' · ') : null;
}
