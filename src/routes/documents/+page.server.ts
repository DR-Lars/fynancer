import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { readDocumentFields, readFiles } from '$lib/server/documentForm';
import {
	deleteDocument,
	DocumentError,
	listDocuments,
	matchesFor,
	updateDocument,
	uploadDocument,
	type DocumentView
} from '$lib/server/services/documents';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const v = url.searchParams.get('view');
	const view: DocumentView = v === 'linked' || v === 'all' ? v : 'unlinked';
	const docs = await listDocuments(db(), view);
	const unlinkedCount =
		view === 'unlinked' ? docs.length : (await listDocuments(db(), 'unlinked')).length;
	// Suggestions only for documents still waiting for a transaction.
	const withMatches = await Promise.all(
		docs.map(async (d) => ({
			...d,
			matches:
				d.transactionId === null && d.kind !== 'certificate'
					? await matchesFor(db(), {
							amountCents: d.amountCents,
							docDate: d.docDate,
							merchant: d.merchant
						})
					: []
		}))
	);
	return { view, docs: withMatches, unlinkedCount };
};

export const actions: Actions = {
	upload: async ({ request }) => {
		const form = await request.formData();
		const files = readFiles(form);
		if (!files.length) return fail(400, { error: 'Choose one or more files.' });
		const fields = readDocumentFields(form);
		if (typeof fields === 'string') return fail(400, { error: fields });
		const problems: string[] = [];
		let added = 0;
		for (const f of files) {
			try {
				// Amount and date only make sense for a single file.
				await uploadDocument(
					db(),
					{ filename: f.name, bytes: new Uint8Array(await f.arrayBuffer()) },
					files.length === 1 ? fields : { kind: fields.kind }
				);
				added++;
			} catch (e) {
				if (e instanceof DocumentError) problems.push(`${f.name}: ${e.message}`);
				else throw e;
			}
		}
		if (problems.length) return fail(400, { error: problems.join(' '), added });
		return { added };
	},
	edit: async ({ request }) => {
		const form = await request.formData();
		const fields = readDocumentFields(form);
		if (typeof fields === 'string') return fail(400, { error: fields });
		await updateDocument(db(), Number(form.get('id')), fields);
	},
	link: async ({ request }) => {
		const form = await request.formData();
		await updateDocument(db(), Number(form.get('id')), {
			transactionId: Number(form.get('transactionId'))
		});
	},
	unlink: async ({ request }) => {
		await updateDocument(db(), Number((await request.formData()).get('id')), {
			transactionId: null
		});
	},
	delete: async ({ request }) => {
		await deleteDocument(db(), Number((await request.formData()).get('id')));
	}
};
