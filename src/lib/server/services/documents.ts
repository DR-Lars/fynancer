import { createHash } from 'node:crypto';
import { and, asc, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, attachments, taxTags, transactions } from '../db/schema';
import { sniffMime, suggestMatches, type DocumentFacts } from './documentMatch';

export class DocumentError extends Error {
	constructor(
		message: string,
		readonly existingId?: number
	) {
		super(message);
	}
}

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const DOCUMENT_KINDS = ['receipt', 'invoice', 'certificate', 'other'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export interface DocumentInput {
	kind?: DocumentKind;
	transactionId?: number | null;
	amountCents?: number | null;
	docDate?: string | null;
	merchant?: string | null;
	note?: string | null;
	taxTagId?: number | null;
	taxYear?: number | null;
}

/** Everything but the file itself (lists never load the bytes). */
const meta = {
	id: attachments.id,
	filename: attachments.filename,
	mimeType: attachments.mimeType,
	sizeBytes: attachments.sizeBytes,
	kind: attachments.kind,
	transactionId: attachments.transactionId,
	amountCents: attachments.amountCents,
	docDate: attachments.docDate,
	merchant: attachments.merchant,
	note: attachments.note,
	taxTagId: attachments.taxTagId,
	taxYear: attachments.taxYear,
	createdAt: attachments.createdAt
};

const clean = (s: string | null | undefined) => s?.trim() || null;

/** Stores an uploaded file. The same file twice is refused (pointing at the first one). */
export async function uploadDocument(
	db: Db,
	file: { filename: string; bytes: Uint8Array },
	input: DocumentInput = {}
): Promise<number> {
	if (!file.bytes.length) throw new DocumentError('The file is empty.');
	if (file.bytes.length > MAX_DOCUMENT_BYTES)
		throw new DocumentError('The file is larger than 15 MB.');
	const mime = sniffMime(file.bytes);
	if (!mime) throw new DocumentError('Only PDF and images (JPEG, PNG, WebP, HEIC) are accepted.');
	const sha256 = createHash('sha256').update(file.bytes).digest('hex');
	const [dup] = await db
		.select({ id: attachments.id })
		.from(attachments)
		.where(eq(attachments.sha256, sha256));
	if (dup) throw new DocumentError('This file was uploaded before.', dup.id);

	const [row] = await db
		.insert(attachments)
		.values({
			filename: file.filename.replace(/[/\\]/g, '_').slice(0, 200) || 'document',
			mimeType: mime,
			sizeBytes: file.bytes.length,
			sha256,
			data: Buffer.from(file.bytes),
			kind: input.kind ?? 'receipt',
			transactionId: input.transactionId ?? null,
			amountCents: input.amountCents ?? null,
			docDate: input.docDate ?? null,
			merchant: clean(input.merchant),
			note: clean(input.note),
			taxTagId: input.taxTagId ?? null,
			taxYear: input.taxYear ?? null
		})
		.returning({ id: attachments.id });
	return row.id;
}

export async function updateDocument(db: Db, id: number, input: DocumentInput): Promise<void> {
	const set: Partial<typeof attachments.$inferInsert> = {};
	if (input.kind !== undefined) set.kind = input.kind;
	if (input.transactionId !== undefined) set.transactionId = input.transactionId;
	if (input.amountCents !== undefined) set.amountCents = input.amountCents;
	if (input.docDate !== undefined) set.docDate = input.docDate;
	if (input.merchant !== undefined) set.merchant = clean(input.merchant);
	if (input.note !== undefined) set.note = clean(input.note);
	if (input.taxTagId !== undefined) set.taxTagId = input.taxTagId;
	if (input.taxYear !== undefined) set.taxYear = input.taxYear;
	if (Object.keys(set).length) await db.update(attachments).set(set).where(eq(attachments.id, id));
}

export async function deleteDocument(db: Db, id: number): Promise<void> {
	await db.delete(attachments).where(eq(attachments.id, id));
}

/** The file itself, for viewing or downloading. */
export async function documentFile(db: Db, id: number) {
	const [row] = await db
		.select({
			filename: attachments.filename,
			mimeType: attachments.mimeType,
			data: attachments.data
		})
		.from(attachments)
		.where(eq(attachments.id, id));
	return row ?? null;
}

export async function getDocument(db: Db, id: number) {
	const [row] = await db.select(meta).from(attachments).where(eq(attachments.id, id));
	return row ?? null;
}

export type DocumentView = 'unlinked' | 'linked' | 'all';

export async function listDocuments(db: Db, view: DocumentView = 'all') {
	const where: SQL | undefined =
		view === 'unlinked'
			? and(isNull(attachments.transactionId), sql`${attachments.kind} <> 'certificate'`)
			: view === 'linked'
				? sql`${attachments.transactionId} is not null`
				: undefined;
	return db
		.select({
			...meta,
			txDate: transactions.bookingDate,
			txAmountCents: transactions.amountCents,
			txCounterparty: transactions.counterpartyName,
			taxTagName: taxTags.name
		})
		.from(attachments)
		.leftJoin(transactions, eq(transactions.id, attachments.transactionId))
		.leftJoin(taxTags, eq(taxTags.id, attachments.taxTagId))
		.where(where)
		.orderBy(desc(attachments.createdAt), desc(attachments.id));
}

export async function documentsFor(db: Db, transactionId: number) {
	return db
		.select(meta)
		.from(attachments)
		.where(eq(attachments.transactionId, transactionId))
		.orderBy(asc(attachments.id));
}

/** Certificates (attesten) for one income year, with or without a tax tag (e.g. pension 281.60). */
export async function certificatesFor(db: Db, year: number) {
	return db
		.select(meta)
		.from(attachments)
		.where(and(eq(attachments.taxYear, year), eq(attachments.kind, 'certificate')))
		.orderBy(asc(attachments.id));
}

/**
 * Bank transactions that fit a document (amount, date, merchant), best first. Looks within
 * 45 days of the document date, or at the same amount when there is no date.
 */
export async function matchesFor(db: Db, doc: DocumentFacts, limit = 5) {
	if (doc.amountCents === null && !doc.docDate) return [];
	const parts: SQL[] = [eq(transactions.status, 'booked')];
	if (doc.docDate) {
		parts.push(
			sql`${transactions.bookingDate} between ${doc.docDate}::date - 45 and ${doc.docDate}::date + 45`
		);
	}
	if (doc.amountCents !== null) {
		const want = -doc.amountCents;
		const lo = Math.min(Math.round(want * 0.98), Math.round(want * 1.02));
		const hi = Math.max(Math.round(want * 0.98), Math.round(want * 1.02));
		parts.push(sql`${transactions.amountCents} between ${lo} and ${hi}`);
	}
	const candidates = await db
		.select({
			id: transactions.id,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents,
			counterpartyName: transactions.counterpartyName,
			description: transactions.description,
			accountName: accounts.name,
			documents: sql<number>`(select count(*) from ${attachments} a where a.transaction_id = ${transactions.id})::int`
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.where(and(...parts))
		.limit(500);
	const best = suggestMatches(doc, candidates, limit);
	return best.map((b) => ({ ...candidates.find((c) => c.id === b.id)!, score: b.score }));
}
