import {
	pgTable,
	pgEnum,
	serial,
	bigserial,
	integer,
	bigint,
	text,
	char,
	boolean,
	date,
	jsonb,
	timestamp,
	customType,
	uniqueIndex,
	index,
	primaryKey
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType() {
		return 'bytea';
	}
});

export const accountType = pgEnum('account_type', [
	'checking',
	'savings',
	'investment',
	'cash',
	'credit'
]);

export const transactionStatus = pgEnum('transaction_status', ['booked', 'rejected']);

export const balanceSource = pgEnum('balance_source', [
	'bank',
	'calculated',
	'manual',
	'portfolio'
]);

/** Bank accounts. Accounts whose export has no IBAN (Keytrade) are created by hand. */
export const accounts = pgTable('accounts', {
	id: serial('id').primaryKey(),
	bank: text('bank').notNull(),
	iban: text('iban').unique(),
	name: text('name').notNull(),
	type: accountType('type').notNull().default('checking'),
	currency: char('currency', { length: 3 }).notNull().default('EUR'),
	isOwn: boolean('is_own').notNull().default(true),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/** Remembers which account to use for a bank whose export has no account number. */
export const importProfiles = pgTable('import_profiles', {
	bank: text('bank').primaryKey(),
	defaultAccountId: integer('default_account_id').references(() => accounts.id, {
		onDelete: 'set null'
	})
});

/** One uploaded file. The original bytes are kept so imports can always be re-run. */
export const importBatches = pgTable('import_batches', {
	id: serial('id').primaryKey(),
	bank: text('bank').notNull(),
	filename: text('filename').notNull(),
	fileHash: text('file_hash').notNull().unique(),
	file: bytea('file').notNull(),
	rowCount: integer('row_count').notNull(),
	insertedCount: integer('inserted_count').notNull(),
	duplicateCount: integer('duplicate_count').notNull(),
	skippedCount: integer('skipped_count').notNull(),
	warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/** Every row exactly as it appeared in the file. Never modified. */
export const transactionsRaw = pgTable(
	'transactions_raw',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		batchId: integer('batch_id')
			.notNull()
			.references(() => importBatches.id, { onDelete: 'cascade' }),
		rowNumber: integer('row_number').notNull(),
		data: jsonb('data').$type<Record<string, string>>().notNull()
	},
	(t) => [index('transactions_raw_batch_idx').on(t.batchId)]
);

/** Normalised transactions. Derived data (categories, transfers, …) lives in other tables. */
export const transactions = pgTable(
	'transactions',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		batchId: integer('batch_id')
			.notNull()
			.references(() => importBatches.id, { onDelete: 'cascade' }),
		rawId: bigint('raw_id', { mode: 'number' }).references(() => transactionsRaw.id, {
			onDelete: 'set null'
		}),
		bookingDate: date('booking_date').notNull(),
		valueDate: date('value_date'),
		amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
		currency: char('currency', { length: 3 }).notNull(),
		counterpartyName: text('counterparty_name'),
		counterpartyIban: text('counterparty_iban'),
		counterpartyBic: text('counterparty_bic'),
		description: text('description'),
		structuredReference: text('structured_reference'),
		transactionType: text('transaction_type'),
		bankReference: text('bank_reference'),
		status: transactionStatus('status').notNull().default('booked'),
		statusReason: text('status_reason'),
		balanceAfterCents: bigint('balance_after_cents', { mode: 'number' }),
		dedupHash: text('dedup_hash').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('transactions_account_dedup_uq').on(t.accountId, t.dedupHash),
		index('transactions_account_date_idx').on(t.accountId, t.bookingDate),
		index('transactions_date_idx').on(t.bookingDate),
		index('transactions_counterparty_iban_idx').on(t.counterpartyIban)
	]
);

/** End-of-day balance per account. */
export const balances = pgTable(
	'balances',
	{
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		date: date('date').notNull(),
		balanceCents: bigint('balance_cents', { mode: 'number' }).notNull(),
		source: balanceSource('source').notNull()
	},
	(t) => [primaryKey({ columns: [t.accountId, t.date] })]
);
