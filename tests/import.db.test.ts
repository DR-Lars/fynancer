/**
 * Runs the import service against a real PostgreSQL database.
 * Skipped unless TEST_DATABASE_URL is set, e.g.:
 *   TEST_DATABASE_URL=postgres://fynancer:fynancer@localhost:5432/fynancer_test npm test
 * The database is wiped before the tests run.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb, type Db } from '../src/lib/server/db';
import { importBankFile } from '../src/lib/server/services/imports';
import { listTransactions } from '../src/lib/server/services/transactions';
import { createAccount, listAccounts } from '../src/lib/server/services/accounts';
import { ensureDefaultCategories, listCategories } from '../src/lib/server/services/categories';
import { refreshDerived, setCategory, setSplit } from '../src/lib/server/services/categorize';
import { saveRule } from '../src/lib/server/services/rules';
import { listTransfers, rejectTransfer } from '../src/lib/server/services/transfers';
import { importPortfolioFile, currentPositions } from '../src/lib/server/services/portfolio';
import {
	balanceSeries,
	currentBalances,
	setManualBalance
} from '../src/lib/server/services/balances';
import { listRecurring } from '../src/lib/server/services/recurring';
import { forecast } from '../src/lib/server/services/forecast';
import { updateAccount } from '../src/lib/server/services/accounts';
import { accountEnvelopes, putAsideByRole } from '../src/lib/server/services/savings';
import { monthlyTotals } from '../src/lib/server/services/dashboard';

const url = process.env.TEST_DATABASE_URL;
const fixture = (name: string) =>
	new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

describe.skipIf(!url)('import into PostgreSQL', () => {
	let db: Db;
	let close: () => Promise<void>;

	beforeAll(async () => {
		const c = createDb(url!);
		db = c.db;
		close = () => c.client.end();
		await db.execute(
			sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`
		);
		await migrate(db, { migrationsFolder: 'drizzle' });
		await ensureDefaultCategories(db);
	});
	afterAll(async () => close?.());

	it('asks for an account when the file has none', async () => {
		await expect(
			importBankFile(db, { filename: 'kt.csv', bytes: fixture('keytrade.csv') })
		).rejects.toThrow(/Choose an account/);
	});

	it('imports Keytrade into a new account and remembers it', async () => {
		const s = await importBankFile(db, {
			filename: 'kt.csv',
			bytes: fixture('keytrade.csv'),
			newAccountName: 'Keytrade current'
		});
		expect(s).toMatchObject({ inserted: 64, duplicates: 0, alreadyImported: false });
	});

	it('recognises the same file again', async () => {
		const s = await importBankFile(db, { filename: 'kt.csv', bytes: fixture('keytrade.csv') });
		expect(s.alreadyImported).toBe(true);
	});

	it('does not duplicate rows from an overlapping export', async () => {
		const text = readFileSync(new URL('./fixtures/keytrade.csv', import.meta.url), 'utf8');
		const lines = text.trimEnd().split('\n');
		const overlap = [...lines.slice(0, 11), 'X;07/12/2026;07/12/2026;;;-12,34;EUR'].join('\n');
		// No account given: the remembered Keytrade account is used.
		const s = await importBankFile(db, {
			filename: 'kt2.csv',
			bytes: new TextEncoder().encode(overlap)
		});
		expect(s).toMatchObject({ inserted: 1, duplicates: 10 });
		expect(s.accounts[0].name).toBe('Keytrade current');
	});

	it('imports KBC with balances and identical same-day payments', async () => {
		const s = await importBankFile(db, {
			filename: 'kbc.csv',
			bytes: fixture('kbc.csv'),
			newAccountName: 'KBC'
		});
		expect(s).toMatchObject({ inserted: 147, duplicates: 0, warnings: [] });
		const acc = (await listAccounts(db)).find((a) => a.name === 'KBC')!;
		expect(acc.balanceCents).toBe(10000);
		expect(acc.balanceDate).toBe('2026-12-03');
		const ten = await listTransactions(db, {
			accountId: acc.id,
			from: '2026-11-26',
			to: '2026-11-26'
		});
		expect(ten.total).toBe(10);
	});

	it('creates the KBC account from the IBAN in a ;-delimited export', async () => {
		const s = await importBankFile(db, {
			filename: 'kbc2.csv',
			bytes: fixture('kbc-semicolon.csv')
		});
		expect(s).toMatchObject({ inserted: 147, duplicates: 0, warnings: [] });
		expect(s.accounts).toEqual([{ id: expect.any(Number), name: 'KBC ····2345' }]);
		const acc = (await listAccounts(db)).find((a) => a.iban === 'BE12345678912345')!;
		expect(acc.balanceCents).toBe(10000);
	});

	it('keeps refused Hello Bank payments out of the totals', async () => {
		const s = await importBankFile(db, {
			filename: 'hb.csv',
			bytes: fixture('hellobank.csv'),
			newAccountName: 'Hello'
		});
		expect(s).toMatchObject({ inserted: 441, rejected: 2 });
		const acc = (await listAccounts(db)).find((a) => a.name === 'Hello')!;
		const r = await listTransactions(db, { accountId: acc.id, pageSize: 1 });
		expect(r.total).toBe(441);
		expect(r.incomeCents + r.expenseCents).toBe(25993);
	});

	it('imports ING without the 0,00 lines', async () => {
		const s = await importBankFile(db, {
			filename: 'ing.csv',
			bytes: fixture('ing.csv'),
			newAccountName: 'ING'
		});
		expect(s).toMatchObject({ inserted: 121, skipped: 2 });
	});

	it('searches descriptions and types', async () => {
		const r = await listTransactions(db, { search: 'domicili' });
		expect(r.total).toBe(98);
	});

	it('recognises transfers to an own account that is added by hand', async () => {
		const kbc = (await listAccounts(db)).find((a) => a.iban === 'BE12345678912345')!;
		const before = await listTransactions(db, { accountId: kbc.id, pageSize: 1 });
		await createAccount(db, {
			bank: 'other',
			name: 'Savings',
			iban: 'BE86 1234 5678 9123',
			type: 'savings'
		});
		const r = await refreshDerived(db);
		expect(r.confirmed).toBeGreaterThan(40);
		const after = await listTransactions(db, { accountId: kbc.id, pageSize: 1 });
		// Transfers drop out of income and spending.
		expect(after.incomeCents).toBeLessThan(before.incomeCents);
		expect(after.expenseCents).toBeGreaterThan(before.expenseCents);
		// Only spending to other parties is left on this account.
		const other = await listTransactions(db, {
			accountId: kbc.id,
			category: 'none',
			pageSize: 500
		});
		expect(other.rows.every((t) => t.counterpartyIban !== 'BE86123456789123')).toBe(true);
	});

	it('applies rules, but never over a manual choice', async () => {
		const cats = await listCategories(db);
		const streaming = cats.find((c) => c.label === 'Subscriptions › Streaming')!;
		const software = cats.find((c) => c.label === 'Subscriptions › Software')!;
		await saveRule(db, null, {
			name: 'Streaming',
			priority: 10,
			enabled: true,
			categoryId: streaming.id,
			conditions: { counterpartyIban: 'NL94DEUT7023221035' }
		});
		const r = await refreshDerived(db);
		expect(r.categorised).toBe(8);
		const hits = await listTransactions(db, { category: streaming.id });
		expect(hits.total).toBe(8);

		await setCategory(db, [hits.rows[0].id], software.id);
		await refreshDerived(db);
		expect((await listTransactions(db, { category: streaming.id })).total).toBe(7);
		const manual = await listTransactions(db, { category: software.id });
		expect(manual.rows[0].categories[0]).toMatchObject({ id: software.id, source: 'manual' });
	});

	it('counts uncategorised rows the same way as the filter', async () => {
		const all = await listTransactions(db, { pageSize: 1 });
		const none = await listTransactions(db, { category: 'none', pageSize: 1 });
		expect(all.uncategorised).toBe(none.total);
		expect(none.total).toBeLessThan(all.total);
	});

	it('splits a transaction over categories', async () => {
		const cats = await listCategories(db);
		const groceries = cats.find((c) => c.label === 'Food › Groceries')!;
		const household = cats.find((c) => c.label === 'Shopping › Household')!;
		const t = (
			await listTransactions(db, { search: '', direction: 'out', category: 'none', pageSize: 1 })
		).rows[0];
		await expect(
			setSplit(db, t.id, [
				{ categoryId: groceries.id, amountCents: -1 },
				{ categoryId: household.id, amountCents: -1 }
			])
		).rejects.toThrow(/add up/);
		await setSplit(db, t.id, [
			{ categoryId: groceries.id, amountCents: t.amountCents + 100 },
			{ categoryId: household.id, amountCents: -100 }
		]);
		const after = (await listTransactions(db, { category: household.id })).rows.find(
			(r) => r.id === t.id
		)!;
		expect(after.categories).toHaveLength(2);
	});

	it('remembers a rejected transfer', async () => {
		const [first] = (await listTransfers(db)).filter((t) => t.status === 'confirmed');
		await rejectTransfer(db, first.id);
		const r = await refreshDerived(db);
		expect((await listTransfers(db)).some((t) => t.id === first.id)).toBe(false);
		expect(r.confirmed).toBeGreaterThan(0);
	});

	it('detects recurring payments, but not transfers', async () => {
		const series = await listRecurring(db);
		const nl = series.find((x) => x.counterpartyIban === 'NL94DEUT7023221035');
		expect(nl).toMatchObject({ interval: 'monthly', status: 'active', categoryName: 'Streaming' });
		// The monthly +500 from the own savings account is a transfer, not income.
		const own = series.filter((x) => x.counterpartyIban === 'BE86123456789123');
		expect(own.length).toBeGreaterThan(0);
		expect(own.every((x) => x.isTransfer)).toBe(true);
	});

	it('imports a Keytrade portfolio once', async () => {
		const bytes = fixture('20261208_Portfolio_Keytrade.xlsx');
		const s = await importPortfolioFile(db, {
			filename: '20261208_Portfolio_Keytrade.xlsx',
			bytes,
			newAccountName: 'Keytrade beleggingen'
		});
		expect(s).toMatchObject({ positions: 6, transactionsInserted: 6, snapshotDate: '2026-12-08' });
		expect((await importPortfolioFile(db, { filename: 'again.xlsx', bytes })).alreadyImported).toBe(
			true
		);
		const pos = await currentPositions(db);
		expect(pos).toHaveLength(6);
		expect(pos.reduce((a, p) => a + p.marketValueCents, 0)).toBe(601506);
	});

	it('calculates balances from a known balance and builds net worth', async () => {
		const accs = await listAccounts(db);
		const hello = accs.find((a) => a.name === 'Hello')!;
		await setManualBalance(db, hello.id, '2026-12-03', 25000);
		const current = await currentBalances(db);
		expect(current.get(hello.id)).toMatchObject({ cents: 25000, date: '2026-12-03' });
		const kbc = accs.find((a) => a.iban === 'BE12345678912345')!;
		expect(current.get(kbc.id)?.cents).toBe(10000);

		const series = await balanceSeries(db, ['2026-11-30', '2026-12-08']);
		const h = series.find((x) => x.accountId === hello.id)!;
		// 03/12: -29,76 happened after 30/11, so the month-end balance was 297,76.
		expect(h.values).toEqual([25000 + 2976, 25000]);
		const inv = series.find((x) => x.name === 'Keytrade beleggingen')!;
		expect(inv.values).toEqual([50000, 601506]);
		expect(inv.estimated).toEqual([true, false]);
	});

	it('forecasts the balance with recurring items', async () => {
		const f = (await forecast(db, 2))!;
		expect(f.accounts.length).toBeGreaterThanOrEqual(2);
		expect(f.items.some((i) => i.label.startsWith('NL94') && i.date === '2026-12-20')).toBe(true);
		expect(f.monthEnds).toHaveLength(3);
	});

	it('replaces a same-day portfolio snapshot completely', async () => {
		const acc = (await listAccounts(db)).find((a) => a.name === 'Keytrade beleggingen')!;
		const bytes = fixture('20261208_Portfolio_7637620.xlsx');
		const s = await importPortfolioFile(db, {
			filename: '20261208_Portfolio_7637620.xlsx',
			bytes,
			accountId: acc.id
		});
		expect(s.positions).toBe(4);
		const pos = await currentPositions(db);
		expect(pos).toHaveLength(4);
		expect(pos.reduce((a, p) => a + p.marketValueCents, 0)).toBe(1347947);
	});

	it('uses account roles: envelopes, put aside, business left out', async () => {
		const accs = await listAccounts(db);
		const kbc = accs.find((a) => a.iban === 'BE12345678912345')!;
		const savings = accs.find((a) => a.name === 'Savings')!;
		const hello = accs.find((a) => a.name === 'Hello')!;
		const before = await monthlyTotals(db, '2024-01-01', '2026-12-31');
		const helloIncome = (await listTransactions(db, { accountId: hello.id, pageSize: 1 }))
			.incomeCents;

		await updateAccount(db, kbc.id, {
			name: kbc.name,
			type: 'checking',
			isOwn: true,
			role: 'short_term',
			monthlyTargetCents: 50000
		});
		await updateAccount(db, savings.id, {
			name: 'Savings',
			type: 'savings',
			isOwn: true,
			role: 'main'
		});
		await updateAccount(db, hello.id, {
			name: 'Hello',
			type: 'checking',
			isOwn: true,
			role: 'business'
		});
		await refreshDerived(db);

		// Business income no longer counts as personal income.
		const after = await monthlyTotals(db, '2024-01-01', '2026-12-31');
		const sum = (m: typeof before) => m.reduce((s, x) => s + x.incomeCents, 0);
		const helloInRange = (
			await listTransactions(db, {
				accountId: hello.id,
				from: '2024-01-01',
				to: '2026-12-31',
				pageSize: 1
			})
		).incomeCents;
		expect(sum(before) - sum(after)).toBe(helloInRange);
		// …but filtering on the account still shows its own totals.
		expect((await listTransactions(db, { accountId: hello.id, pageSize: 1 })).incomeCents).toBe(
			helloIncome
		);

		// KBC envelope: November 2026 has +500 in from the savings account on 30/11,
		// and -343,51 out to it on 27/11.
		const env = await accountEnvelopes(db, '2026-11', 3);
		const k = env.find((e) => e.id === kbc.id)!;
		const nov = k.months.find((m) => m.month === '2026-11')!;
		expect(nov.inFromOwn).toBe(50000 + 27282 + 13474);
		expect(nov.putAside).toBe(nov.inFromOwn + nov.outToOwn);
		expect(k.targetCents).toBe(50000);
		expect(env.at(-1)!.role).toBe('business');

		const put = await putAsideByRole(db, '2026-11-01', '2026-11-30');
		expect(put.shortTerm).toBe(nov.putAside);
	});
});
