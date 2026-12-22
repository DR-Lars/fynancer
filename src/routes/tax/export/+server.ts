import { db } from '$lib/server/db/client';
import { taxYear } from '$lib/server/services/taxTags';
import type { RequestHandler } from './$types';

const euro = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const cell = (v: string | number | null) => {
	const s = v === null ? '' : String(v);
	return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** All tagged transactions of a year as CSV (semicolon, decimal comma: opens in Excel nl-BE). */
export const GET: RequestHandler = async ({ url }) => {
	const year = Number(url.searchParams.get('year')) || new Date().getFullYear();
	const data = await taxYear(db(), year);
	const lines = [
		[
			'Tag',
			'Code',
			'Date',
			'Counterparty',
			'IBAN',
			'Amount',
			'Counterparty total',
			'Counts',
			'Description',
			'Account'
		].join(';')
	];
	for (const t of data.tags) {
		for (const c of t.summary.counterparties) {
			for (const r of c.rows) {
				lines.push(
					[
						t.name,
						t.taxCode,
						r.bookingDate,
						c.label,
						c.iban,
						euro(r.amountCents),
						euro(c.totalCents),
						c.qualifies ? 'yes' : 'no (below minimum)',
						r.description,
						r.accountName
					]
						.map(cell)
						.join(';')
				);
			}
		}
	}
	for (const p of data.pension) {
		lines.push(
			[
				'Pension savings',
				'1361',
				`${year}`,
				p.name,
				null,
				euro(p.paidCents),
				euro(p.paidCents),
				'yes',
				`${p.payments} payments`,
				p.name
			]
				.map(cell)
				.join(';')
		);
	}
	return new Response('\uFEFF' + lines.join('\r\n') + '\r\n', {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="fynancer-tax-${year}.csv"`
		}
	});
};
