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
import { reviewQueue } from '../src/lib/server/services/learning';
import { budgetMonth, setBudget } from '../src/lib/server/services/budgets';
import { linkTransaction, unlinkTransaction } from '../src/lib/server/services/links';
import { pensionYears } from '../src/lib/server/services/savings';
import { getTransaction } from '../src/lib/server/services/transactions';
import {
	alertSettings,
	listAlerts,
	markAllSeen,
	newAlertCount,
	refreshAlerts,
	saveAlertSettings,
	setAlertStatus
} from '../src/lib/server/services/alerts';
import {
	deleteTaxTag,
	ensureDefaultTaxTags,
	excludeTaxTag,
	listTaxTags,
	resetTaxTag,
	setTaxTag,
	taxTagsFor,
	taxYear,
	taxYears
} from '../src/lib/server/services/taxTags';
import {
	addSharedCost,
	listPeople,
	personLedger,
	recordSettlement,
	savePerson,
	shareTransaction,
	sharingFor,
	removeSharedCost,
	removeSettlement
} from '../src/lib/server/services/shared';
import { spendingByCategory } from '../src/lib/server/services/dashboard';
import {
	certificatesFor,
	DocumentError,
	documentFile,
	documentsFor,
	listDocuments,
	matchesFor,
	updateDocument,
	uploadDocument
} from '../src/lib/server/services/documents';
import { getReport, generateReport, listReports } from '../src/lib/server/services/report';
import { runJobs, saveEmailSettings } from '../src/lib/server/services/jobs';
import { generateKeyPairSync } from 'node:crypto';
import {
	completeConnection,
	consentAlerts,
	listConnections,
	startConnection,
	syncConnection
} from '../src/lib/server/services/bankSync';
import { EnableBankingClient } from '../src/lib/server/services/enableBanking';
import { callTool, TOOLS, inputSchema } from '../src/lib/server/ai/tools';
import { getChat, runChat, type ChatEvent } from '../src/lib/server/ai/chat';
import { embedTransactions } from '../src/lib/server/ai/embeddings';
import { suggestWithLlm } from '../src/lib/server/ai/categorize';
import { writeReportSummary } from '../src/lib/server/ai/reportSummary';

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
		await ensureDefaultTaxTags(db);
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

	it('learns from a manual category and applies it to the same counterparty', async () => {
		const cats = await listCategories(db);
		const going = cats.find((c) => c.label === 'Leisure › Going out')!;
		// KBC pays BE72 7350 6363 4816 several times ("Biere", "Kapsalon"…).
		const rows = (
			await listTransactions(db, { search: 'BE72735063634816', direction: 'out', pageSize: 50 })
		).rows;
		expect(rows.length).toBeGreaterThan(2);
		await setCategory(db, [rows[0].id], going.id);
		const others = await listTransactions(db, {
			search: 'BE72735063634816',
			direction: 'out',
			pageSize: 50
		});
		const learned = others.rows.filter((r) => r.id !== rows[0].id);
		expect(
			learned.every(
				(r) => r.categories[0]?.id === going.id && r.categories[0]?.source === 'similarity'
			)
		).toBe(true);
		const q = await reviewQueue(db);
		expect(q.applied.some((a) => a.id === learned[0].id)).toBe(true);
	});

	it('tracks a monthly budget per category', async () => {
		const cats = await listCategories(db);
		const subs = cats.find((c) => c.label === 'Subscriptions')!;
		await setBudget(db, subs.id, 2000);
		const m = await budgetMonth(db, '2026-11');
		const line = m.lines.find((l) => l.categoryId === subs.id)!;
		expect(line.budgetCents).toBe(2000);
		// Streaming 9,99 in November (KBC), counted in the main category.
		expect(line.spentCents).toBeGreaterThanOrEqual(999);
		await setBudget(db, subs.id, null);
		expect(
			(await budgetMonth(db, '2026-11')).lines.find((l) => l.categoryId === subs.id)!.budgetCents
		).toBeNull();
	});

	it('links payments to a pension savings account and tracks the yearly maximum', async () => {
		const pensionId = await createAccount(db, {
			bank: 'other',
			name: 'Pensioensparen',
			iban: null,
			type: 'pension'
		});
		const accs = await listAccounts(db);
		const p = accs.find((a) => a.id === pensionId)!;
		expect(p).toMatchObject({ role: 'long_term', yearlyCapCents: 105000, taxRatePct: 30 });

		// Two Keytrade -131,25 payments in 2026 become pension payments.
		const kt = accs.find((a) => a.name === 'Keytrade current')!;
		const pay = (await listTransactions(db, { accountId: kt.id, search: '', pageSize: 200 })).rows
			.filter((r) => r.amountCents === -13125)
			.slice(0, 2);
		for (const t of pay) await linkTransaction(db, { transactionId: t.id, accountId: pensionId });

		const linked = await getTransaction(db, pay[0].id);
		expect(linked?.transfer?.reason).toContain('linked by you');
		expect(linked?.categories[0]).toMatchObject({ kind: 'transfer' });

		const [year] = await pensionYears(db, 2026);
		expect(year).toMatchObject({
			paidCents: 26250,
			payments: 2,
			expectedTaxReductionCents: 7875,
			remainingCents: 105000 - 26250
		});
		// The pension account's value is what went in (estimated, nothing imported).
		expect((await currentBalances(db)).get(pensionId)).toMatchObject({
			cents: 26250,
			estimated: true
		});

		await unlinkTransaction(db, pay[1].id);
		expect((await pensionYears(db, 2026))[0].paidCents).toBe(13125);
	});

	it('links a payment to the portfolio as a fund purchase', async () => {
		const inv = (await listAccounts(db)).find((a) => a.name === 'Keytrade beleggingen')!;
		const kt = (await listAccounts(db)).find((a) => a.name === 'Keytrade current')!;
		const t = (await listTransactions(db, { accountId: kt.id, pageSize: 200 })).rows.find(
			(r) => r.amountCents === -50000
		)!;
		await linkTransaction(db, {
			transactionId: t.id,
			accountId: inv.id,
			newSecurity: { symbol: 'BE0001', name: 'Test fund' },
			quantity: '12,5'.replace(',', '.')
		});
		const after = await getTransaction(db, t.id);
		expect(after?.transfer?.reason).toContain('Keytrade beleggingen');
		await expect(linkTransaction(db, { transactionId: t.id, accountId: kt.id })).rejects.toThrow(
			/account the transaction is on/
		);
	});

	it('raises alerts and keeps seen and dismissed across a refresh', async () => {
		// The fixtures are older than 90 days before the newest data: look back further.
		await saveAlertSettings(db, { ...(await alertSettings(db)), lookbackDays: 3650 });
		const open = await listAlerts(db);
		expect(open.length).toBeGreaterThan(0);
		// Hello Bank's refused payments.
		const refused = open.filter((a) => a.type === 'refused');
		expect(refused.length).toBeGreaterThan(0);
		expect(refused[0].severity).toBe('critical');
		// The KBC sample's balance chain is complete.
		expect(open.filter((a) => a.type === 'balance_break')).toEqual([]);

		await setAlertStatus(db, [refused[0].id], 'dismissed');
		await markAllSeen(db);
		expect(await newAlertCount(db)).toBe(0);
		await refreshAlerts(db);
		expect(await newAlertCount(db)).toBe(0);
		expect((await listAlerts(db, 'dismissed')).map((a) => a.key)).toEqual([refused[0].key]);
		expect((await listAlerts(db)).some((a) => a.key === refused[0].key)).toBe(false);

		// Back to the default: old alerts drop out.
		await saveAlertSettings(db, { ...(await alertSettings(db)), lookbackDays: 1 });
		expect(
			(await listAlerts(db, 'all')).every((a) => a.type !== 'refused' || a.date >= '2026')
		).toBe(true);
	});

	it('tags transactions for the tax return by rule and by hand', async () => {
		const tags = await listTaxTags(db);
		expect(tags.map((t) => t.systemKey)).toEqual(['gifts', 'childcare', 'service_vouchers']);
		const gifts = tags.find((t) => t.systemKey === 'gifts')!;
		await expect(deleteTaxTag(db, gifts.id)).rejects.toThrow(/Built-in/);
		// Seeding again keeps your edits.
		await db.execute(sql`update tax_tags set rate_pct = 25 where id = ${gifts.id}`);
		await ensureDefaultTaxTags(db);
		expect((await listTaxTags(db)).find((t) => t.id === gifts.id)!.ratePct).toBe(25);
		await db.execute(sql`update tax_tags set rate_pct = 30 where id = ${gifts.id}`);

		// A rule that only sets a tax tag leaves categories alone.
		const before = await listTransactions(db, { search: 'NL94DEUT7023221035', pageSize: 500 });
		await saveRule(db, null, {
			name: 'Streaming as gift (test)',
			priority: 50,
			enabled: true,
			categoryId: null,
			taxTagId: gifts.id,
			conditions: { counterpartyIban: 'NL94DEUT7023221035' }
		});
		const r = await refreshDerived(db);
		expect(r.taxTagged).toBe(before.total);
		const tagged = await listTransactions(db, { taxTagId: gifts.id, pageSize: 500 });
		expect(tagged.total).toBe(before.total);
		expect(tagged.rows.map((t) => t.categories)).toEqual(before.rows.map((t) => t.categories));
		expect(tagged.rows[0].taxTags).toEqual([{ id: gifts.id, name: gifts.name }]);

		// Removed by hand: stays removed after a refresh; undo hands it back to the rule.
		const first = tagged.rows[0];
		await excludeTaxTag(db, first.id, gifts.id);
		await refreshDerived(db);
		expect((await listTransactions(db, { taxTagId: gifts.id })).total).toBe(before.total - 1);
		expect((await taxTagsFor(db, first.id))[0]).toMatchObject({ excluded: true, source: 'manual' });
		await resetTaxTag(db, first.id, gifts.id);
		expect((await taxTagsFor(db, first.id))[0]).toMatchObject({ excluded: false, source: 'rule' });

		// By hand with a partial amount.
		await setTaxTag(db, [first.id], gifts.id, 500);
		await refreshDerived(db);
		expect((await taxTagsFor(db, first.id))[0]).toMatchObject({
			amountCents: 500,
			source: 'manual'
		});

		const year = Number(first.bookingDate.slice(0, 4));
		expect(await taxYears(db)).toContain(year);
		const y = await taxYear(db, year);
		const g = y.tags.find((t) => t.id === gifts.id)!.summary;
		const inYear = tagged.rows.filter((t) => t.bookingDate.startsWith(String(year)));
		expect(g.count).toBe(inYear.length);
		expect(g.paidCents).toBe(
			inYear.reduce((s, t) => s + (t.id === first.id ? 500 : -t.amountCents), 0)
		);
		expect(g.reductionCents).toBe(Math.round((g.eligibleCents * 30) / 100));
	});

	it('keeps track of shared costs and repayments', async () => {
		const out = (await listTransactions(db, { direction: 'out', pageSize: 5 })).rows[0];
		const inc = (await listTransactions(db, { direction: 'in', pageSize: 500 })).rows.find(
			(t) => t.counterpartyIban && t.amountCents <= Math.round(Math.abs(out.amountCents) / 2)
		)!;
		const tom = await savePerson(db, null, { name: 'Tom', iban: inc.counterpartyIban });

		await shareTransaction(db, out.id, tom, { percent: 50 });
		await shareTransaction(db, out.id, tom, { percent: 50 }); // again: updates, no duplicate
		const half = Math.round(Math.abs(out.amountCents) / 2);
		expect((await sharingFor(db, out.id)).shares).toMatchObject([
			{ personId: tom, amountCents: half }
		]);
		await expect(shareTransaction(db, out.id, tom, { percent: 0 })).rejects.toThrow(/percentage/);

		// Tom paid a concert: you owe him 20.
		await addSharedCost(db, {
			personId: tom,
			date: out.bookingDate,
			description: 'Concert',
			totalCents: 4000,
			amountCents: -2000
		});
		let l = await personLedger(db, tom);
		expect(l!.balanceCents).toBe(half - 2000);

		// His transfer is suggested (if it is after the first shared cost) and settles part of it.
		await recordSettlement(db, { personId: tom, transactionId: inc.id });
		await expect(recordSettlement(db, { personId: tom, transactionId: inc.id })).rejects.toThrow(
			/already/
		);
		l = await personLedger(db, tom);
		expect(l!.balanceCents).toBe(half - 2000 - inc.amountCents);
		expect(l!.ledger.map((e) => e.kind).sort()).toEqual(['cost', 'cost', 'settlement']);
		expect((await sharingFor(db, inc.id)).settlement).toMatchObject({ personId: tom });
		expect((await listPeople(db)).find((p) => p.id === tom)!.balanceCents).toBe(l!.balanceCents);
	});

	it('counts only your own part in the totals', async () => {
		const cats = await listCategories(db);
		// A categorised personal payment without shares yet.
		const pay = (await listTransactions(db, { direction: 'out', pageSize: 500 })).rows.find(
			(t) =>
				t.categories.length === 1 &&
				t.categories[0].kind === 'expense' &&
				t.myAmountCents === t.amountCents &&
				t.amountCents <= -2000
		)!;
		const month = pay.bookingDate.slice(0, 7);
		const from = `${month}-01`;
		const to = `${month}-31`;
		const catId = pay.categories[0].id;
		const mainOf = (id: number) => {
			const c = cats.find((x) => x.id === id)!;
			return c.parentId ?? c.id;
		};
		const snapshot = async () => {
			const [m] = await monthlyTotals(db, from, to);
			const byCat = await spendingByCategory(db, from, to);
			const b = await budgetMonth(db, month);
			const list = await listTransactions(db, { from, to, pageSize: 1 });
			return {
				expense: m.expenseCents,
				income: m.incomeCents,
				cat: byCat.find((c) => c.categoryId === mainOf(catId))?.cents ?? 0,
				budget: b.totalSpentCents,
				listOut: list.expenseCents
			};
		};
		const before = await snapshot();
		const sara = await savePerson(db, null, { name: 'Sara' });

		// Half of the payment is Sara's: spending drops by that half everywhere.
		await shareTransaction(db, pay.id, sara, { percent: 50 });
		const half = Math.round(Math.abs(pay.amountCents) / 2);
		const shared = await snapshot();
		expect(shared.expense - before.expense).toBe(half);
		expect(shared.listOut - before.listOut).toBe(half);
		expect(before.cat - shared.cat).toBe(half);
		expect(before.budget - shared.budget).toBe(half);
		const row = (
			await listTransactions(db, {
				search: '',
				from: pay.bookingDate,
				to: pay.bookingDate,
				pageSize: 500
			})
		).rows.find((t) => t.id === pay.id)!;
		expect(row.myAmountCents).toBe(pay.amountCents + half);

		// Her repayment isn't income.
		const inc = (
			await listTransactions(db, { direction: 'in', from, to, pageSize: 500 })
		).rows.find(
			(t) => t.myAmountCents === t.amountCents && t.categories.every((c) => c.kind !== 'transfer')
		);
		if (inc) {
			await recordSettlement(db, { personId: sara, transactionId: inc.id });
			const repaid = await snapshot();
			expect(shared.income - repaid.income).toBe(inc.amountCents);
			const st = (await sharingFor(db, inc.id)).settlement!;
			await removeSettlement(db, st.id);
		}

		// She paid a €30 concert, your part €15 in the same category: counts as spending.
		await addSharedCost(db, {
			personId: sara,
			date: pay.bookingDate,
			description: 'Concert',
			totalCents: 3000,
			amountCents: -1500,
			categoryId: catId
		});
		const offBank = await snapshot();
		expect(offBank.expense - shared.expense).toBe(-1500);
		expect(offBank.cat - shared.cat).toBe(1500);
		expect(offBank.budget - shared.budget).toBe(1500);
		expect(offBank.listOut).toBe(shared.listOut); // not a bank transaction

		// Undo: back to where we started.
		for (const e of (await personLedger(db, sara))!.ledger)
			if (e.kind === 'cost') await removeSharedCost(db, e.id);
		expect(await snapshot()).toEqual(before);
	});

	it('stores receipts and finds the matching transaction', async () => {
		const pay = (await listTransactions(db, { direction: 'out', pageSize: 1 })).rows[0];
		const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n' + pay.id);
		const id = await uploadDocument(
			db,
			{ filename: 'receipt.pdf', bytes: pdf },
			{ amountCents: -pay.amountCents, docDate: pay.bookingDate, merchant: pay.counterpartyName }
		);
		// Same file again: refused, pointing at the first one.
		await expect(uploadDocument(db, { filename: 'again.pdf', bytes: pdf })).rejects.toMatchObject({
			existingId: id
		});
		await expect(
			uploadDocument(db, {
				filename: 'x.html',
				bytes: new TextEncoder().encode('<html>hello world</html>')
			})
		).rejects.toBeInstanceOf(DocumentError);

		expect((await listDocuments(db, 'unlinked')).map((d) => d.id)).toContain(id);
		const m = await matchesFor(db, {
			amountCents: -pay.amountCents,
			docDate: pay.bookingDate,
			merchant: pay.counterpartyName
		});
		expect(m.map((x) => x.id)).toContain(pay.id);

		await updateDocument(db, id, { transactionId: pay.id });
		expect((await documentsFor(db, pay.id)).map((d) => d.id)).toEqual([id]);
		expect((await listDocuments(db, 'unlinked')).map((d) => d.id)).not.toContain(id);
		expect((await listTransactions(db, { direction: 'out', pageSize: 1 })).rows[0].documents).toBe(
			1
		);
		const f = await documentFile(db, id);
		expect(f!.mimeType).toBe('application/pdf');
		expect(new Uint8Array(f!.data)).toEqual(pdf);

		// A certificate for the tax return of a year, not linked to a transaction.
		const gifts = (await listTaxTags(db)).find((t) => t.systemKey === 'gifts')!;
		const cert = await uploadDocument(
			db,
			{ filename: 'attest.pdf', bytes: new TextEncoder().encode('%PDF-1.4\nattest 2026') },
			{ kind: 'certificate', taxTagId: gifts.id, taxYear: 2026 }
		);
		expect((await certificatesFor(db, 2026)).map((c) => c.id)).toEqual([cert]);
		expect((await listDocuments(db, 'unlinked')).map((d) => d.id)).not.toContain(cert);
	});

	it('makes the monthly report and emails it once, with new alerts', async () => {
		const until = (await listTransactions(db, { pageSize: 1 })).rows[0].bookingDate;
		const lastFull = (() => {
			const d = new Date(until.slice(0, 7) + '-01T00:00:00Z');
			d.setUTCMonth(d.getUTCMonth() - 1);
			return d.toISOString().slice(0, 7);
		})();

		// By hand: the report has the same totals as the dashboard.
		const r = await generateReport(db, lastFull);
		const [m] = await monthlyTotals(db, `${lastFull}-01`, `${lastFull}-28`);
		expect(r.totals.expenseCents).toBe(m.expenseCents);
		expect(r.complete).toBe(true);
		expect((await listReports(db)).map((x) => x.month)).toContain(lastFull);

		// The job: a fake Postal that records what is sent.
		const sent: { subject: string; to: string[] }[] = [];
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			const b = JSON.parse(String(init.body));
			sent.push({ subject: b.subject, to: b.to });
			return new Response(JSON.stringify({ status: 'success', data: {} }), { status: 200 });
		}) as unknown as typeof fetch;
		const ctx = {
			mail: { postalUrl: 'https://postal.test', apiKey: 'k', from: 'f@example.com' },
			appUrl: 'https://fyn.test',
			fetchImpl
		};

		// Nothing to send while email is off; the report for the month before `now` is made.
		const now = new Date(`${until.slice(0, 7)}-02T08:00:00Z`);
		await db.execute(sql`delete from reports where month = ${lastFull}`);
		const run1 = await runJobs(db, now, ctx);
		expect(run1.report).toBe(lastFull);
		expect(sent).toHaveLength(0);
		expect((await getReport(db, lastFull))!.automatic).toBe(true);

		// Switched on: the next month's report goes out once; alerts only from now on.
		await db.execute(sql`delete from reports where month = ${lastFull}`);
		await saveEmailSettings(db, {
			to: 'lars@example.com',
			reportEnabled: true,
			alertsEnabled: true
		});
		const run2 = await runJobs(db, now, ctx);
		expect(run2.report).toBe(lastFull);
		expect(sent.map((s) => s.subject)).toEqual([expect.stringMatching(/^Fynancer · /)]);
		expect((await getReport(db, lastFull))!.emailedTo).toBe('lars@example.com');
		expect(run2.alertsEmailed).toBeUndefined(); // existing alerts are older than the switch

		// A new critical alert after the switch.
		await db.execute(
			sql`insert into alerts (key, type, severity, date, title) values ('test:mail', 'refused', 'critical', ${until}, 'Test refused payment')`
		);
		const run3 = await runJobs(db, now, ctx);
		expect(run3.report).toBeUndefined();
		expect(run3.alertsEmailed).toBeGreaterThan(0);
		expect(sent.at(-1)!.subject).toMatch(/new alert/);
		const run4 = await runJobs(db, now, ctx);
		expect(run4.alertsEmailed).toBeUndefined();
		expect(sent).toHaveLength(2);
	});

	it('syncs a bank through Enable Banking without counting exported rows twice', async () => {
		const kbc = (await listAccounts(db)).find((a) => a.bank === 'kbc' && a.iban)!;
		const existing = (await db.execute<{
			booking_date: string;
			amount_cents: number;
			counterparty_iban: string | null;
		}>(
			sql`select booking_date::text, amount_cents::int, counterparty_iban from transactions
				where account_id = ${kbc.id} and status = 'booked' order by booking_date desc, id desc limit 3`
		)) as unknown as {
			booking_date: string;
			amount_cents: number;
			counterparty_iban: string | null;
		}[];
		const latest = existing[0].booking_date;
		const shift = (d: string, n: number) =>
			new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
		const ebTx = (ref: string, date: string, cents: number, iban: string | null) => ({
			entry_reference: ref,
			transaction_amount: { currency: 'EUR', amount: (Math.abs(cents) / 100).toFixed(2) },
			credit_debit_indicator: cents < 0 ? 'DBIT' : 'CRDT',
			status: 'BOOK',
			booking_date: date,
			creditor_account: cents < 0 && iban ? { iban } : null,
			debtor_account: cents > 0 && iban ? { iban } : null,
			creditor: { name: 'X' },
			debtor: { name: 'Y' },
			remittance_information: ['synced']
		});
		// The same three payments the export already has (the bank reports them a day later),
		// and two new ones.
		const bankRows = [
			...existing.map((e, i) =>
				ebTx(`OLD${i}`, shift(e.booking_date, 1), e.amount_cents, e.counterparty_iban)
			),
			ebTx('NEW1', shift(latest, 1), -4242, 'BE68539007547034'),
			ebTx('NEW2', shift(latest, 2), 10000, null)
		];

		const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
		let status = 200;
		const seen: string[] = [];
		const fetchImpl = (async (u: string, init: RequestInit) => {
			const path = u.replace('https://eb.test', '');
			seen.push(`${init.method} ${path}`);
			const json = (b: unknown) => new Response(JSON.stringify(b), { status });
			if (status !== 200) return json({ error: 'EXPIRED_SESSION', message: 'gone' });
			if (path === '/auth') return json({ url: 'https://bank.test/consent' });
			if (path === '/sessions')
				return json({
					session_id: `s-${seen.length}`,
					accounts: [
						{ uid: `u-${seen.length}`, account_id: { iban: kbc.iban }, name: 'Zichtrekening' }
					],
					access: { valid_until: new Date(Date.now() + 5 * 86_400_000).toISOString() }
				});
			if (path.includes('/transactions')) return json({ transactions: bankRows });
			if (path.includes('/balances'))
				return json({
					balances: [
						{
							balance_type: 'CLBD',
							balance_amount: { currency: 'EUR', amount: '1234.56' },
							reference_date: shift(latest, 2)
						}
					]
				});
			return new Response('{}', { status: 404 });
		}) as unknown as typeof fetch;
		const client = new EnableBankingClient(
			{
				appId: 'app',
				privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
				apiUrl: 'https://eb.test'
			},
			fetchImpl
		);

		// Connect: consent screen, then the bank sends us back.
		const url = await startConnection(
			db,
			client,
			{ name: 'KBC', country: 'BE' },
			'https://fyn.test/sync/callback'
		);
		expect(url).toBe('https://bank.test/consent');
		const [{ state }] = (await db.execute<{ state: string }>(
			sql`select state from bank_connections where status = 'pending'`
		)) as unknown as { state: string }[];
		const done = await completeConnection(db, client, { code: 'c1', state });
		expect(done.accounts).toEqual([{ accountId: kbc.id, name: kbc.name, created: false }]);
		await expect(completeConnection(db, client, { code: 'c1', state })).rejects.toThrow(/expired/);

		// First sync: only the two new payments are added; the others are recognised.
		const before = (await listTransactions(db, { accountId: kbc.id, pageSize: 1 })).total;
		const r1 = await syncConnection(db, client, done.connectionId);
		expect(r1[0]).toMatchObject({ fetched: 5, inserted: 2, duplicates: 3, balance: true });
		expect((await listTransactions(db, { accountId: kbc.id, pageSize: 1 })).total).toBe(before + 2);
		expect(seen.some((s) => s.includes(`date_from=${shift(latest, -7)}`))).toBe(true);
		const [twins] = (await db.execute<{ n: number }>(
			sql`select count(*)::int as n from transactions where account_id = ${kbc.id} and twin_hash like 'eb:%'`
		)) as unknown as { n: number }[];
		expect(twins.n).toBe(3);

		// Again: nothing new, no empty batch.
		const batches = async () =>
			(
				(await db.execute<{ n: number }>(
					sql`select count(*)::int as n from import_batches where filename like 'Bank sync%'`
				)) as unknown as { n: number }[]
			)[0].n;
		expect(await batches()).toBe(1);
		const r2 = await syncConnection(db, client, done.connectionId);
		expect(r2[0].inserted).toBe(0);
		expect(await batches()).toBe(1);
		const bal = await currentBalances(db);
		expect(bal.get(kbc.id)).toMatchObject({ cents: 123456, estimated: false });

		// 4.3: five days left → a warning alert that goes out with the alert email.
		expect((await consentAlerts(db)).map((a) => [a.severity, a.title])).toEqual([
			['warning', 'KBC sync ends in 4 days']
		]);
		await refreshDerived(db);
		expect((await listAlerts(db)).some((a) => a.type === 'consent_expiring')).toBe(true);

		// The bank ends the consent: sync stops and the alert turns critical.
		status = 401;
		await expect(syncConnection(db, client, done.connectionId)).rejects.toThrow(/gone/);
		expect((await listConnections(db))[0].status).toBe('expired');
		expect((await consentAlerts(db))[0]).toMatchObject({
			severity: 'critical',
			title: 'KBC sync has stopped'
		});

		// Renewing replaces the old connection and keeps where syncing got to.
		status = 200;
		await startConnection(
			db,
			client,
			{ name: 'KBC', country: 'BE' },
			'https://fyn.test/sync/callback'
		);
		const [{ state: s2 }] = (await db.execute<{ state: string }>(
			sql`select state from bank_connections where status = 'pending'`
		)) as unknown as { state: string }[];
		await completeConnection(db, client, { code: 'c2', state: s2 });
		const conns = await listConnections(db);
		expect(conns).toHaveLength(1);
		expect(conns[0]).toMatchObject({ status: 'active' });
		expect(conns[0].accounts[0].syncedUntil).toBe(shift(latest, 2));

		// Clean up so the other tests' figures are unaffected.
		await db.execute(sql`delete from import_batches where filename like 'Bank sync%'`);
		await db.execute(sql`update transactions set twin_hash = null`);
		await db.execute(sql`delete from bank_connections`);
		await refreshDerived(db);
	});

	it('answers every AI tool read-only, with euros instead of cents', async () => {
		for (const t of TOOLS) {
			expect(inputSchema(t)).toMatchObject({ type: 'object' });
			const args =
				t.name === 'compare_periods'
					? { aFrom: '2026-01-01', aTo: '2026-03-31', bFrom: '2026-04-01', bTo: '2026-06-30' }
					: {};
			const r = await callTool(db, t.name, args);
			expect(r.ok, `${t.name}: ${r.text}`).toBe(true);
			expect(r.text).not.toMatch(/Cents"/);
		}
		const found = JSON.parse(
			(await callTool(db, 'find_transactions', { category: 'uncategorised', limit: 3 })).text
		);
		expect(found.rows.length).toBeLessThanOrEqual(3);
		expect(typeof found.matching).toBe('number');
		const bad = await callTool(db, 'find_transactions', { category: 'Nope' });
		expect(bad).toMatchObject({ ok: false });
		expect(bad.text).toMatch(/Categories:/);
		expect((await callTool(db, 'budget_month', { month: 'May' })).text).toMatch(/Invalid/);
		expect((await callTool(db, 'drop_tables', {})).ok).toBe(false);

		// Writes are impossible inside a tool call.
		await expect(
			db.transaction(async (tx) => {
				await tx.execute(sql`set transaction read only`);
				await tx.execute(sql`delete from alerts`);
			})
		).rejects.toMatchObject({ cause: expect.objectContaining({ code: '25006' }) }); // read_only_sql_transaction
	});

	it('answers a chat question through the tools and keeps the conversation', async () => {
		const requests: { messages: { role: string; content: string | null }[] }[] = [];
		const fetchImpl = (async (_u: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body));
			requests.push(body);
			const last = body.messages.at(-1);
			const chunks =
				last.role === 'user'
					? [
							{
								choices: [
									{
										delta: {
											tool_calls: [
												{ index: 0, id: 't1', function: { name: 'pension_year', arguments: '{}' } },
												{ index: 1, id: 't2', function: { name: 'nope', arguments: '{}' } }
											]
										}
									}
								]
							}
						]
					: [{ choices: [{ delta: { content: 'You paid € 393,75.' } }] }];
			return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(''), {
				status: 200
			});
		}) as unknown as typeof fetch;
		const events: ChatEvent[] = [];
		const cfg = { baseUrl: 'http://llm.test/v1', model: 'm' };
		const id = await runChat(db, cfg, {
			chatId: null,
			question: 'How much pension savings this year?',
			onEvent: (e) => events.push(e),
			fetchImpl
		});
		expect(events.map((e) => e.type)).toEqual([
			'chat',
			'tool',
			'tool_done',
			'tool',
			'tool_done',
			'text',
			'done'
		]);
		expect(
			events.filter((e) => e.type === 'tool_done').map((e) => (e as { ok: boolean }).ok)
		).toEqual([true, false]);
		const tools = requests[1].messages.filter((m) => m.role === 'tool');
		expect(tools[0].content).toMatch(/paidEur/);
		expect(tools[1].content).toMatch(/Unknown tool/);

		// A follow-up sends the earlier question and answer, not the tool traffic.
		await runChat(db, cfg, {
			chatId: id,
			question: 'And last year?',
			onEvent: () => {},
			fetchImpl
		});
		expect(requests[2].messages.map((m) => m.role)).toEqual([
			'system',
			'user',
			'assistant',
			'user'
		]);
		const c = await getChat(db, id);
		expect(c!.chat.title).toBe('How much pension savings this year?');
		expect(c!.messages.filter((m) => m.role === 'tool' && m.isError)).toHaveLength(2);
	});

	it('uses embeddings to place look-alikes and the model for the rest', async () => {
		const cats = await listCategories(db);
		const leisure = cats.find((c) => c.label === 'Leisure')!;
		const [ref] = (await db.execute<{ account_id: number; batch_id: number }>(
			sql`select account_id, batch_id from transactions order by id limit 1`
		)) as unknown as { account_id: number; batch_id: number }[];
		const ins = async (name: string, desc: string, cents: number) =>
			(
				(await db.execute<{ id: number }>(sql`
					insert into transactions (account_id, batch_id, booking_date, amount_cents, currency, counterparty_name, description, dedup_hash)
					values (${ref.account_id}, ${ref.batch_id}, '2026-12-01', ${cents}, 'EUR', ${name}, ${desc}, ${'test:' + name})
					returning id`)) as unknown as { id: number }[]
			)[0].id;
		const known = await ins('Sportoase', 'beurtenkaart', -4000);
		const unknown = await ins('Zwembad Lotto Arena', 'abonnement', -4500);
		await setCategory(db, [known], leisure.id);

		// A stand-in model: the two swimming texts mean the same, everything else is unrelated.
		const embedFetch = (async (_u: string, init: RequestInit) => {
			const { input } = JSON.parse(String(init.body)) as { input: string[] };
			return Response.json({
				data: input.map((t, index) => ({
					index,
					embedding: /Sportoase|Zwembad/.test(t) ? [1, 0, 0] : [0, 1, 0]
				}))
			});
		}) as unknown as typeof fetch;
		const cfg = { baseUrl: 'http://llm.test/v1', model: 'm', embedModel: 'e' };
		expect(await embedTransactions(db, cfg, { fetchImpl: embedFetch })).toBeGreaterThan(100);
		expect(await embedTransactions(db, cfg, { fetchImpl: embedFetch })).toBe(0);
		await refreshDerived(db);
		const t = await getTransaction(db, unknown);
		expect(t!.categories).toMatchObject([{ id: leisure.id, source: 'similarity' }]);

		// The model as last resort: suggestions only, with the right direction.
		const groceries = cats.find((c) => /Groceries/.test(c.label))!;
		const salary = cats.find((c) => /Salary/.test(c.label))!;
		const chatFetch = (async (_u: string, init: RequestInit) => {
			const prompt = JSON.parse(String(init.body)).messages[0].content as string;
			const ids = [...prompt.matchAll(/^(\d+) \| \S+ \| (-?[\d.]+)/gm)].map((m) => ({
				id: Number(m[1]),
				out: Number(m[2]) < 0
			}));
			const answer = ids.map((x, i) => ({
				id: x.id,
				categoryId: i === 0 ? salary.id : groceries.id, // the first one is wrong on purpose
				confidence: 0.9,
				reason: 'test'
			}));
			return new Response(
				`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(answer) } }] })}\n\n`
			);
		}) as unknown as typeof fetch;
		const made = await suggestWithLlm(db, cfg, { fetchImpl: chatFetch, limit: 10, batch: 5 });
		expect(made).toBeGreaterThan(0);
		expect(made).toBeLessThan(10);
		expect(await suggestWithLlm(db, cfg, { fetchImpl: chatFetch, limit: 10 })).toBeLessThanOrEqual(
			10
		);
		const q = await reviewQueue(db);
		const aiItems = q.suggested.filter((x) => x.suggestion!.basis.startsWith('AI (m)'));
		expect(aiItems.length).toBeGreaterThan(0);
		expect(aiItems.every((x) => x.suggestion!.confidence <= 0.7)).toBe(true);
		expect(
			aiItems.every((x) => x.amountCents < 0 || x.suggestion!.categoryId !== groceries.id)
		).toBe(true);

		await db.execute(sql`delete from transactions where dedup_hash like 'test:%'`);
		await db.execute(sql`delete from ai_suggestions`);
		await refreshDerived(db);
	});

	it('writes a summary for the monthly report and emails it along', async () => {
		const month = (await listReports(db))[0].month;
		const prompts: string[] = [];
		const llmFetch = (async (_u: string, init: RequestInit) => {
			prompts.push(JSON.parse(String(init.body)).messages[0].content);
			const text = 'Je gaf minder uit dan vorige maand.';
			return new Response(
				`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
			);
		}) as unknown as typeof fetch;
		const cfg = { baseUrl: 'http://llm.test/v1', model: 'qwen' };
		await writeReportSummary(db, cfg, month, 'nl', llmFetch);
		expect(prompts[0]).toMatch(/in Dutch/);
		expect(prompts[0]).not.toMatch(/Cents"/);
		expect((await getReport(db, month))!).toMatchObject({
			aiSummary: 'Je gaf minder uit dan vorige maand.',
			aiSummaryModel: 'qwen'
		});
		// Making the report again drops the summary of the old figures.
		await generateReport(db, month);
		expect((await getReport(db, month))!.aiSummary).toBeNull();

		// The monthly job writes it before emailing.
		const sent: string[] = [];
		const fetchImpl = (async (u: string, init: RequestInit) => {
			if (u.startsWith('http://llm.test')) return llmFetch(u, init);
			sent.push(JSON.parse(String(init.body)).plain_body);
			return Response.json({ status: 'success', data: {} });
		}) as unknown as typeof fetch;
		await db.execute(sql`delete from reports where month = ${month}`);
		const next = new Date(Date.parse(month + '-01T00:00:00Z'));
		next.setUTCMonth(next.getUTCMonth() + 1, 16);
		const r = await runJobs(db, next, {
			mail: { postalUrl: 'https://postal.test', apiKey: 'k', from: 'f@example.com' },
			fetchImpl,
			llm: { ...cfg, embedModel: undefined }
		});
		expect(r).toMatchObject({ report: month, reportSummary: true });
		expect(sent.find((b) => b.includes('Je gaf minder uit'))).toBeTruthy();
	});
});
