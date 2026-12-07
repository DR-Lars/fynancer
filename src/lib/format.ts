const money = new Map<string, Intl.NumberFormat>();

/** Formats integer cents as Belgian currency, e.g. -1234 → "-12,34 €". */
export function formatCents(cents: number | null | undefined, currency = 'EUR'): string {
	if (cents === null || cents === undefined) return '–';
	let f = money.get(currency);
	if (!f) {
		f = new Intl.NumberFormat('nl-BE', { style: 'currency', currency });
		money.set(currency, f);
	}
	return f.format(cents / 100);
}

/** ISO date → DD/MM/YYYY */
export function formatDate(iso: string | null | undefined): string {
	if (!iso) return '–';
	const [y, m, d] = iso.slice(0, 10).split('-');
	return `${d}/${m}/${y}`;
}

export function formatIban(iban: string | null | undefined): string {
	return iban ? iban.replace(/(.{4})/g, '$1 ').trim() : '';
}
