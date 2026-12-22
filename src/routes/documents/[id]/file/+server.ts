import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { documentFile } from '$lib/server/services/documents';
import type { RequestHandler } from './$types';

/** The stored file, shown in the browser (or downloaded with ?download). */
export const GET: RequestHandler = async ({ params, url }) => {
	const f = await documentFile(db(), Number(params.id));
	if (!f) error(404, 'Document not found');
	const disposition = url.searchParams.has('download') ? 'attachment' : 'inline';
	return new Response(new Uint8Array(f.data), {
		headers: {
			'content-type': f.mimeType,
			'content-disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, max-age=3600'
		}
	});
};
