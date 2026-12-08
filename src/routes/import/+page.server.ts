import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { parseBankFile, BANK_NAMES, ImportError } from '$lib/server/import';
import { listAccounts } from '$lib/server/services/accounts';
import { deleteImport, importBankFile, listImports } from '$lib/server/services/imports';
import { refreshDerived } from '$lib/server/services/categorize';
import { isKeytradePortfolio, parseKeytradePortfolio } from '$lib/server/import/keytradePortfolio';
import { importPortfolioFile } from '$lib/server/services/portfolio';
import type { Actions, PageServerLoad } from './$types';

const MAX_BYTES = 20 * 1024 * 1024;

export const load: PageServerLoad = async () => {
	const [accounts, imports] = await Promise.all([listAccounts(db()), listImports(db())]);
	return { accounts, imports };
};

async function readUpload(form: FormData) {
	const file = form.get('file');
	if (!(file instanceof File) || file.size === 0) {
		return { error: 'Choose a file first.' } as const;
	}
	if (file.size > MAX_BYTES) return { error: 'The file is larger than 20 MB.' } as const;
	return { file, bytes: new Uint8Array(await file.arrayBuffer()) } as const;
}

export const actions: Actions = {
	preview: async ({ request }) => {
		const upload = await readUpload(await request.formData());
		if ('error' in upload) return fail(400, { error: upload.error });
		try {
			if (await isKeytradePortfolio(upload.bytes)) {
				const p = await parseKeytradePortfolio(upload.bytes, upload.file.name);
				return {
					portfolioPreview: {
						filename: upload.file.name,
						snapshotDate: p.snapshotDate,
						positions: p.positions,
						transactionCount: p.transactions.length,
						marketValueCents: p.positions.reduce((s, x) => s + x.marketValueCents, 0)
					}
				};
			}
			const parsed = parseBankFile(upload.bytes);
			const booked = parsed.transactions.filter((t) => t.status === 'booked');
			return {
				preview: {
					filename: upload.file.name,
					bank: parsed.bank,
					bankName: BANK_NAMES[parsed.bank],
					transactionCount: parsed.transactions.length,
					rejectedCount: parsed.transactions.length - booked.length,
					skipped: parsed.skipped.map((s) => ({ rowNumber: s.rowNumber, reason: s.reason })),
					warnings: parsed.warnings,
					needsAccount: parsed.transactions.some((t) => !t.accountIban),
					firstDate: parsed.transactions.map((t) => t.bookingDate).sort()[0],
					lastDate: parsed.transactions
						.map((t) => t.bookingDate)
						.sort()
						.at(-1),
					incomeCents: booked
						.filter((t) => t.amountCents > 0)
						.reduce((s, t) => s + t.amountCents, 0),
					expenseCents: booked
						.filter((t) => t.amountCents < 0)
						.reduce((s, t) => s + t.amountCents, 0),
					rows: parsed.transactions.slice(0, 15).map((t) => ({
						rowNumber: t.rowNumber,
						bookingDate: t.bookingDate,
						amountCents: t.amountCents,
						currency: t.currency,
						counterparty: t.counterpartyName ?? t.counterpartyIban,
						description: t.description,
						transactionType: t.transactionType,
						status: t.status
					}))
				}
			};
		} catch (e) {
			if (e instanceof ImportError) return fail(400, { error: e.message });
			throw e;
		}
	},

	import: async ({ request }) => {
		const form = await request.formData();
		const upload = await readUpload(form);
		if ('error' in upload) return fail(400, { error: upload.error });

		const accountChoice = String(form.get('account') ?? '');
		const newAccountName = String(form.get('newAccountName') ?? '');
		try {
			if (await isKeytradePortfolio(upload.bytes)) {
				const portfolio = await importPortfolioFile(db(), {
					filename: upload.file.name,
					bytes: upload.bytes,
					accountId: /^\d+$/.test(accountChoice) ? Number(accountChoice) : undefined,
					newAccountName: accountChoice === 'new' ? newAccountName : undefined
				});
				return { portfolio };
			}
			const summary = await importBankFile(db(), {
				filename: upload.file.name,
				bytes: upload.bytes,
				accountId: /^\d+$/.test(accountChoice) ? Number(accountChoice) : undefined,
				newAccountName: accountChoice === 'new' ? newAccountName : undefined
			});
			const derived = summary.inserted ? await refreshDerived(db()) : null;
			return { summary: { ...summary, bankName: BANK_NAMES[summary.bank], derived } };
		} catch (e) {
			if (e instanceof ImportError) return fail(400, { error: e.message });
			throw e;
		}
	},

	delete: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		if (!Number.isInteger(id)) return fail(400, { error: 'Invalid import.' });
		await deleteImport(db(), id);
		await refreshDerived(db());
		return { deleted: id };
	}
};
