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
import { listAccounts } from '../src/lib/server/services/accounts';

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
});
