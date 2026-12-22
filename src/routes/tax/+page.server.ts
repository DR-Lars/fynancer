import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { refreshDerived } from '$lib/server/services/categorize';
import {
	deleteTaxTag,
	saveTaxTag,
	TaxTagError,
	taxYear,
	taxYears,
	type TaxTagInput
} from '$lib/server/services/taxTags';
import {
	certificatesFor,
	deleteDocument,
	DocumentError,
	uploadDocument
} from '$lib/server/services/documents';
import { readFiles } from '$lib/server/documentForm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const years = await taxYears(db());
	const asked = Number(url.searchParams.get('year'));
	const year = asked >= 1990 && asked <= 2100 ? asked : (years[0] ?? new Date().getFullYear());
	return {
		years: years.includes(year) ? years : [year, ...years],
		...(await taxYear(db(), year)),
		certificates: await certificatesFor(db(), year)
	};
};

/** "40" or "12,50" → cents; empty → null; invalid → undefined. */
function cents(v: FormDataEntryValue | null): number | null | undefined {
	const s = String(v ?? '')
		.trim()
		.replace(/\./g, '')
		.replace(',', '.');
	if (!s) return null;
	const n = Math.round(Number(s) * 100);
	return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function readTag(form: FormData): TaxTagInput | string {
	const str = (k: string) => String(form.get(k) ?? '').trim() || null;
	const name = str('name');
	if (!name) return 'Give the tag a name.';
	const rateRaw = str('ratePct');
	const ratePct = rateRaw === null ? null : Number(rateRaw.replace(',', '.'));
	if (ratePct !== null && !(Number.isInteger(ratePct) && ratePct >= 0 && ratePct <= 100))
		return 'The rate is a whole percentage between 0 and 100.';
	const min = cents(form.get('minPerCounterparty'));
	const cap = cents(form.get('yearlyCap'));
	if (min === undefined || cap === undefined) return 'Amounts must be positive numbers.';
	return {
		name,
		description: str('description'),
		ratePct,
		minPerCounterpartyCents: min,
		yearlyCapCents: cap,
		taxCode: str('taxCode')
	};
}

export const actions: Actions = {
	uploadCertificate: async ({ request }) => {
		const form = await request.formData();
		const files = readFiles(form);
		const year = Number(form.get('year'));
		if (!files.length) return fail(400, { certError: 'Choose a file.' });
		try {
			for (const f of files) {
				await uploadDocument(
					db(),
					{ filename: f.name, bytes: new Uint8Array(await f.arrayBuffer()) },
					{
						kind: 'certificate',
						taxTagId: Number(form.get('taxTagId')) || null,
						taxYear: year,
						note: String(form.get('note') ?? '')
					}
				);
			}
		} catch (e) {
			if (e instanceof DocumentError) return fail(400, { certError: e.message });
			throw e;
		}
	},
	deleteCertificate: async ({ request }) => {
		await deleteDocument(db(), Number((await request.formData()).get('id')));
	},
	saveTag: async ({ request }) => {
		const form = await request.formData();
		const tag = readTag(form);
		if (typeof tag === 'string') return fail(400, { tagError: tag, tagId: form.get('id') });
		await saveTaxTag(db(), Number(form.get('id')) || null, tag);
		return { tagSaved: true };
	},
	deleteTag: async ({ request }) => {
		try {
			await deleteTaxTag(db(), Number((await request.formData()).get('id')));
			await refreshDerived(db());
		} catch (e) {
			if (e instanceof TaxTagError) return fail(400, { tagError: e.message });
			throw e;
		}
	}
};
