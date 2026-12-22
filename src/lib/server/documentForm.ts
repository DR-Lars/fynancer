/** Reading document fields from a form (shared by the documents, transaction and tax pages). */
import { DOCUMENT_KINDS, type DocumentInput, type DocumentKind } from './services/documents';

/** "12,50" → 1250; empty → null; invalid → undefined. */
export function euroCents(v: FormDataEntryValue | null): number | null | undefined {
	const s = String(v ?? '')
		.trim()
		.replace(/\s|€/g, '')
		.replace(/\.(?=\d{3}(\D|$))/g, '')
		.replace(',', '.');
	if (!s) return null;
	const n = Math.round(Number(s) * 100);
	return Number.isFinite(n) ? n : undefined;
}

export function readDocumentFields(form: FormData): DocumentInput | string {
	const kind = String(form.get('kind') ?? '');
	const amount = euroCents(form.get('amount'));
	if (amount === undefined) return 'Enter the amount as a number, e.g. 12,50.';
	const date = String(form.get('docDate') ?? '');
	if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Invalid date.';
	return {
		kind: (DOCUMENT_KINDS as readonly string[]).includes(kind) ? (kind as DocumentKind) : undefined,
		amountCents: amount,
		docDate: date || null,
		merchant: String(form.get('merchant') ?? ''),
		note: String(form.get('note') ?? '')
	};
}

export function readFiles(form: FormData): File[] {
	return form.getAll('file').filter((f): f is File => f instanceof File && f.size > 0);
}
