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
	primaryKey,
	real,
	numeric,
	check,
	type AnyPgColumn
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType() {
		return 'bytea';
	}
});

/** pgvector without a fixed size: the size depends on the embedding model (5.4). */
const vector = customType<{ data: number[]; driverData: string }>({
	dataType() {
		return 'vector';
	},
	toDriver: (v) => `[${v.join(',')}]`,
	fromDriver: (v) => JSON.parse(v)
});

export const accountType = pgEnum('account_type', [
	'checking',
	'savings',
	'investment',
	'cash',
	'credit',
	'pension'
]);

/**
 * What an account is for. Lars uses his accounts as envelopes: main (income and daily
 * spending), short-term savings, long-term savings & investments, and business.
 * Business accounts are kept out of personal income, spending, savings rate and net worth.
 */
export const accountRole = pgEnum('account_role', [
	'main',
	'short_term',
	'long_term',
	'business',
	'other'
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
	role: accountRole('role').notNull().default('other'),
	/** How much should go into this account each month (savings roles). */
	monthlyTargetCents: bigint('monthly_target_cents', { mode: 'number' }),
	/** Pension savings: tax-deductible maximum per calendar year (e.g. €1.050 in 2026). */
	yearlyCapCents: bigint('yearly_cap_cents', { mode: 'number' }),
	/** Pension savings: tax reduction in percent on what was paid up to the cap (e.g. 30). */
	taxRatePct: integer('tax_rate_pct'),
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
		/**
		 * Duplicate key of the same payment seen in the other source (bank export vs. bank
		 * sync, phase 4). That copy was not inserted; this row stands for both.
		 */
		twinHash: text('twin_hash'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('transactions_account_dedup_uq').on(t.accountId, t.dedupHash),
		index('transactions_account_twin_idx').on(t.accountId, t.twinHash),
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

// ---------------------------------------------------------------------------
// Categories, rules and transfers (work order 1.4 – 1.6)
// ---------------------------------------------------------------------------

/** expense / income count in totals; transfer (between own accounts) never does. */
export const categoryKind = pgEnum('category_kind', ['expense', 'income', 'transfer']);

/** How a category got onto a transaction. Manual always wins and is never overwritten. */
export const assignmentSource = pgEnum('assignment_source', [
	'manual',
	'rule',
	'transfer',
	'similarity',
	'llm'
]);

export const categories = pgTable(
	'categories',
	{
		id: serial('id').primaryKey(),
		parentId: integer('parent_id').references((): AnyPgColumn => categories.id, {
			onDelete: 'cascade'
		}),
		name: text('name').notNull(),
		kind: categoryKind('kind').notNull(),
		/** Stable key for built-in categories the code relies on (e.g. "internal-transfer"). */
		systemKey: text('system_key').unique(),
		sortOrder: integer('sort_order').notNull().default(0)
	},
	(t) => [uniqueIndex('categories_parent_name_uq').on(sql`coalesce(${t.parentId}, 0)`, t.name)]
);

export interface RuleConditions {
	/** Only for this account. */
	accountId?: number;
	/** "in" = money coming in, "out" = going out. */
	direction?: 'in' | 'out';
	/** Exact counterparty IBAN (normalised, no spaces). */
	counterpartyIban?: string;
	/** Case-insensitive text that must appear in description or counterparty name. */
	textContains?: string;
	/** Exact Hello Bank "Type verrichting" etc. */
	transactionType?: string;
	/** Structured reference (12 digits). */
	structuredReference?: string;
	/** Absolute amount range in cents, inclusive. */
	minAmountCents?: number;
	maxAmountCents?: number;
}

export const rules = pgTable('rules', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	/** Lower runs first; the first matching rule wins. */
	priority: integer('priority').notNull().default(100),
	enabled: boolean('enabled').notNull().default(true),
	conditions: jsonb('conditions').$type<RuleConditions>().notNull(),
	/** What the rule sets: a category, a tax tag (3.2), or both. At least one. */
	categoryId: integer('category_id').references(() => categories.id, { onDelete: 'cascade' }),
	taxTagId: integer('tax_tag_id').references(() => taxTags.id, { onDelete: 'set null' }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * Category per transaction. Normally one row; several rows = a split, whose amounts add up
 * to the transaction amount.
 */
export const transactionCategories = pgTable(
	'transaction_categories',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		transactionId: bigint('transaction_id', { mode: 'number' })
			.notNull()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		categoryId: integer('category_id')
			.notNull()
			.references(() => categories.id, { onDelete: 'cascade' }),
		amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
		source: assignmentSource('source').notNull(),
		ruleId: integer('rule_id').references(() => rules.id, { onDelete: 'set null' }),
		confidence: real('confidence'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('transaction_categories_tx_idx').on(t.transactionId),
		index('transaction_categories_cat_idx').on(t.categoryId)
	]
);

export const transferStatus = pgEnum('transfer_status', ['confirmed', 'suggested']);

/**
 * Money moving between two of the user's own accounts. When only one side has been
 * imported (the counterparty IBAN is an own account), the other side is null.
 */
export const transfers = pgTable(
	'transfers',
	{
		id: serial('id').primaryKey(),
		outTransactionId: bigint('out_transaction_id', { mode: 'number' })
			.unique()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		inTransactionId: bigint('in_transaction_id', { mode: 'number' })
			.unique()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		/** Accounts on both sides, also when only one side was imported. */
		outAccountId: integer('out_account_id').references(() => accounts.id, { onDelete: 'cascade' }),
		inAccountId: integer('in_account_id').references(() => accounts.id, { onDelete: 'cascade' }),
		status: transferStatus('status').notNull(),
		/** Confirmed by the user: kept when detection runs again. */
		manual: boolean('manual').notNull().default(false),
		/** Why it was matched, shown on the review page. */
		reason: text('reason').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		check(
			'transfers_has_side',
			sql`${t.outTransactionId} is not null or ${t.inTransactionId} is not null`
		)
	]
);

/** Pairs the user rejected, so detection never proposes them again. */
export const transferRejections = pgTable(
	'transfer_rejections',
	{
		transactionId: bigint('transaction_id', { mode: 'number' })
			.notNull()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		otherTransactionId: bigint('other_transaction_id', { mode: 'number' }).references(
			() => transactions.id,
			{ onDelete: 'cascade' }
		)
	},
	(t) => [
		uniqueIndex('transfer_rejections_uq').on(
			t.transactionId,
			sql`coalesce(${t.otherTransactionId}, 0)`
		)
	]
);

// ---------------------------------------------------------------------------
// Recurring payments (2.1)
// ---------------------------------------------------------------------------

export const recurringInterval = pgEnum('recurring_interval', [
	'weekly',
	'monthly',
	'quarterly',
	'yearly'
]);
export const recurringStatus = pgEnum('recurring_status', ['active', 'late', 'ended']);

/** Detected series. Fully recomputed by refreshDerived; dismissed keys are skipped. */
export const recurringSeries = pgTable(
	'recurring_series',
	{
		id: serial('id').primaryKey(),
		/** Stable identity across recomputes: account | direction | group | amount bucket. */
		key: text('key').notNull().unique(),
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		direction: text('direction').$type<'in' | 'out'>().notNull(),
		label: text('label').notNull(),
		counterpartyIban: text('counterparty_iban'),
		interval: recurringInterval('interval').notNull(),
		lastAmountCents: bigint('last_amount_cents', { mode: 'number' }).notNull(),
		previousAmountCents: bigint('previous_amount_cents', { mode: 'number' }),
		averageAmountCents: bigint('average_amount_cents', { mode: 'number' }).notNull(),
		yearlyCents: bigint('yearly_cents', { mode: 'number' }).notNull(),
		occurrences: integer('occurrences').notNull(),
		firstDate: date('first_date').notNull(),
		lastDate: date('last_date').notNull(),
		nextDate: date('next_date').notNull(),
		status: recurringStatus('status').notNull(),
		/** A fixed amount moved between own accounts (not income or spending). */
		isTransfer: boolean('is_transfer').notNull().default(false),
		categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' })
	},
	(t) => [index('recurring_series_account_idx').on(t.accountId)]
);

export const recurringOccurrences = pgTable(
	'recurring_occurrences',
	{
		seriesId: integer('series_id')
			.notNull()
			.references(() => recurringSeries.id, { onDelete: 'cascade' }),
		transactionId: bigint('transaction_id', { mode: 'number' })
			.notNull()
			.references(() => transactions.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.seriesId, t.transactionId] })]
);

/** Series the user marked "not recurring". */
export const recurringDismissals = pgTable('recurring_dismissals', {
	key: text('key').primaryKey(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// ---------------------------------------------------------------------------
// Investments (2.3)
// ---------------------------------------------------------------------------

export const securities = pgTable('securities', {
	id: serial('id').primaryKey(),
	/** Always text, leading zeros stripped ("0093502762" and 93502762 are the same). */
	symbol: text('symbol').notNull().unique(),
	name: text('name').notNull(),
	type: text('type'),
	currency: char('currency', { length: 3 }).notNull().default('EUR')
});

export const securityTransactions = pgTable(
	'security_transactions',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		securityId: integer('security_id')
			.notNull()
			.references(() => securities.id, { onDelete: 'cascade' }),
		/** The import it came from; null when entered by hand from a bank transaction. */
		batchId: integer('batch_id').references(() => importBatches.id, { onDelete: 'cascade' }),
		/** The bank transaction it was linked to by hand (cash that paid for the buy). */
		transactionId: bigint('transaction_id', { mode: 'number' })
			.unique()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		date: date('date').notNull(),
		valueDate: date('value_date'),
		/** Buy, Sell, Dividend, … as the broker calls it. */
		type: text('type').notNull(),
		quantity: numeric('quantity', { precision: 20, scale: 8 }).notNull(),
		price: numeric('price', { precision: 20, scale: 8 }),
		fxRate: numeric('fx_rate', { precision: 20, scale: 8 }),
		amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
		dedupHash: text('dedup_hash').notNull()
	},
	(t) => [uniqueIndex('security_transactions_dedup_uq').on(t.accountId, t.dedupHash)]
);

/** Holdings as the broker reported them on the export date. */
export const positionSnapshots = pgTable(
	'position_snapshots',
	{
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		securityId: integer('security_id')
			.notNull()
			.references(() => securities.id, { onDelete: 'cascade' }),
		date: date('date').notNull(),
		batchId: integer('batch_id')
			.notNull()
			.references(() => importBatches.id, { onDelete: 'cascade' }),
		quantity: numeric('quantity', { precision: 20, scale: 8 }).notNull(),
		averagePrice: numeric('average_price', { precision: 20, scale: 8 }),
		lastPrice: numeric('last_price', { precision: 20, scale: 8 }),
		costCents: bigint('cost_cents', { mode: 'number' }),
		marketValueCents: bigint('market_value_cents', { mode: 'number' }).notNull()
	},
	(t) => [primaryKey({ columns: [t.accountId, t.securityId, t.date] })]
);

// ---------------------------------------------------------------------------
// Budgets (2.5)
// ---------------------------------------------------------------------------

/** Monthly budget per category (main or subcategory). Same amount every month. */
export const budgets = pgTable('budgets', {
	categoryId: integer('category_id')
		.primaryKey()
		.references(() => categories.id, { onDelete: 'cascade' }),
	monthlyCents: bigint('monthly_cents', { mode: 'number' }).notNull()
});

// ---------------------------------------------------------------------------
// Settings and alerts (3.1)
// ---------------------------------------------------------------------------

/** Editable settings (thresholds that change over time), one JSON value per key. */
export const settings = pgTable('settings', {
	key: text('key').primaryKey(),
	value: jsonb('value').notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const alertSeverity = pgEnum('alert_severity', ['info', 'warning', 'critical']);
export const alertStatus = pgEnum('alert_status', ['new', 'seen', 'dismissed']);

/**
 * Alerts, recomputed by refreshDerived. The key is stable across recomputes, so whether you
 * have seen or dismissed an alert is kept; alerts whose reason is gone are removed.
 */
export const alerts = pgTable(
	'alerts',
	{
		id: serial('id').primaryKey(),
		key: text('key').notNull().unique(),
		type: text('type').notNull(),
		severity: alertSeverity('severity').notNull(),
		/** The day it is about (a transaction date, the end of a month…). */
		date: date('date').notNull(),
		title: text('title').notNull(),
		detail: text('detail'),
		/** Where "open" leads (a transaction, the budgets page…). */
		href: text('href'),
		transactionId: bigint('transaction_id', { mode: 'number' }).references(() => transactions.id, {
			onDelete: 'cascade'
		}),
		accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
		amountCents: bigint('amount_cents', { mode: 'number' }),
		status: alertStatus('status').notNull().default('new'),
		firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
		/** When it went out in an alert email (3.5); null = not emailed. */
		emailedAt: timestamp('emailed_at', { withTimezone: true })
	},
	(t) => [index('alerts_date_idx').on(t.date)]
);

// ---------------------------------------------------------------------------
// Tax tags (3.2)
// ---------------------------------------------------------------------------

/**
 * Tags for the tax return (gifts, childcare, …). Built-in ones have a system key; their
 * values (rate, minimum, maximum, code) are editable because they change over the years.
 */
export const taxTags = pgTable('tax_tags', {
	id: serial('id').primaryKey(),
	systemKey: text('system_key').unique(),
	name: text('name').notNull(),
	description: text('description'),
	/** Tax reduction in percent of the eligible amount (e.g. 30 for gifts). Empty = no estimate. */
	ratePct: integer('rate_pct'),
	/** Only counterparties that received at least this much in the year count (gifts: €40). */
	minPerCounterpartyCents: bigint('min_per_counterparty_cents', { mode: 'number' }),
	/** Eligible amount per year is capped at this. */
	yearlyCapCents: bigint('yearly_cap_cents', { mode: 'number' }),
	/** Code in the tax return, e.g. 1394. */
	taxCode: text('tax_code'),
	sortOrder: integer('sort_order').notNull().default(100),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * Tax tag per transaction. amount_cents is what counts for the tag: by default the payment
 * (positive), a refund counts negative. A manual row always wins over rules; a manual row
 * with excluded = true keeps a rule from tagging that transaction again.
 */
export const transactionTaxTags = pgTable(
	'transaction_tax_tags',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		transactionId: bigint('transaction_id', { mode: 'number' })
			.notNull()
			.references(() => transactions.id, { onDelete: 'cascade' }),
		taxTagId: integer('tax_tag_id')
			.notNull()
			.references(() => taxTags.id, { onDelete: 'cascade' }),
		amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
		source: assignmentSource('source').notNull(),
		ruleId: integer('rule_id').references(() => rules.id, { onDelete: 'cascade' }),
		excluded: boolean('excluded').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [uniqueIndex('transaction_tax_tags_uq').on(t.transactionId, t.taxTagId)]
);

// ---------------------------------------------------------------------------
// Shared costs (3.3)
// ---------------------------------------------------------------------------

/** People you share costs with. The IBAN lets their repayments be recognised. */
export const people = pgTable('people', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	iban: text('iban'),
	note: text('note'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * A cost shared with a person. amount_cents is what they owe you (positive) or you owe them
 * (negative). Linked to the bank transaction when you paid; without one when they paid
 * (or it was cash): then date, description and total are filled in by hand.
 */
export const sharedCosts = pgTable(
	'shared_costs',
	{
		id: serial('id').primaryKey(),
		personId: integer('person_id')
			.notNull()
			.references(() => people.id, { onDelete: 'cascade' }),
		transactionId: bigint('transaction_id', { mode: 'number' }).references(() => transactions.id, {
			onDelete: 'cascade'
		}),
		date: date('date').notNull(),
		description: text('description'),
		/** The whole cost (positive), for context. */
		totalCents: bigint('total_cents', { mode: 'number' }),
		/** Their share as a percentage of the total, when entered that way. */
		percent: integer('percent'),
		amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
		/** For costs without a bank transaction: the category your part counts in. */
		categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [uniqueIndex('shared_costs_tx_person_uq').on(t.transactionId, t.personId)]
);

/**
 * Money that settles a balance: positive = they paid you, negative = you paid them. Linked
 * to the bank transaction of the repayment, or without one (cash).
 */
export const settlements = pgTable('settlements', {
	id: serial('id').primaryKey(),
	personId: integer('person_id')
		.notNull()
		.references(() => people.id, { onDelete: 'cascade' }),
	transactionId: bigint('transaction_id', { mode: 'number' })
		.unique()
		.references(() => transactions.id, { onDelete: 'cascade' }),
	date: date('date').notNull(),
	amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
	note: text('note'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// ---------------------------------------------------------------------------
// Receipts, invoices and certificates (3.4)
// ---------------------------------------------------------------------------

export const attachmentKind = pgEnum('attachment_kind', [
	'receipt',
	'invoice',
	'certificate',
	'other'
]);

/**
 * Uploaded documents, stored in the database (one pg_dump backs up everything). Linked to a
 * transaction, or still waiting for one. Certificates (attesten) for the tax return can also
 * belong to a tax tag and an income year without a transaction.
 */
export const attachments = pgTable(
	'attachments',
	{
		id: serial('id').primaryKey(),
		filename: text('filename').notNull(),
		mimeType: text('mime_type').notNull(),
		sizeBytes: integer('size_bytes').notNull(),
		sha256: text('sha256').notNull().unique(),
		data: bytea('data').notNull(),
		kind: attachmentKind('kind').notNull().default('receipt'),
		transactionId: bigint('transaction_id', { mode: 'number' }).references(() => transactions.id, {
			onDelete: 'set null'
		}),
		/** What the document says, to find the matching transaction (positive = you paid). */
		amountCents: bigint('amount_cents', { mode: 'number' }),
		docDate: date('doc_date'),
		merchant: text('merchant'),
		note: text('note'),
		taxTagId: integer('tax_tag_id').references(() => taxTags.id, { onDelete: 'set null' }),
		taxYear: integer('tax_year'),
		/** Filled in by OCR later. */
		ocrText: text('ocr_text'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('attachments_transaction_idx').on(t.transactionId)]
);

// ---------------------------------------------------------------------------
// Monthly report (3.5)
// ---------------------------------------------------------------------------

/** One report per calendar month: the figures as they were when it was made. */
export const reports = pgTable('reports', {
	id: serial('id').primaryKey(),
	/** YYYY-MM */
	month: text('month').notNull().unique(),
	content: jsonb('content').notNull(),
	generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
	/** Made by the monthly job (true) or by hand. */
	automatic: boolean('automatic').notNull().default(false),
	emailedAt: timestamp('emailed_at', { withTimezone: true }),
	emailedTo: text('emailed_to'),
	emailError: text('email_error'),
	/** Written summary by the local model (5.5); cleared when the report is made again. */
	aiSummary: text('ai_summary'),
	aiSummaryModel: text('ai_summary_model')
});

// ---------------------------------------------------------------------------
// Automatic bank sync through Enable Banking (phase 4)
// ---------------------------------------------------------------------------

export const bankConnectionStatus = pgEnum('bank_connection_status', [
	'pending',
	'active',
	'expired',
	'error'
]);

/** One consent at one bank (PSD2 session). Renewing makes a new one. */
export const bankConnections = pgTable('bank_connections', {
	id: serial('id').primaryKey(),
	aspspName: text('aspsp_name').notNull(),
	aspspCountry: char('aspsp_country', { length: 2 }).notNull(),
	/** Random value that ties the bank's redirect back to this row. */
	state: text('state').notNull().unique(),
	sessionId: text('session_id').unique(),
	status: bankConnectionStatus('status').notNull().default('pending'),
	/** Consent end, as the bank granted it. */
	validUntil: timestamp('valid_until', { withTimezone: true }),
	lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
	lastError: text('last_error'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/** An account inside a connection, tied to one of our accounts. */
export const bankConnectionAccounts = pgTable(
	'bank_connection_accounts',
	{
		id: serial('id').primaryKey(),
		connectionId: integer('connection_id')
			.notNull()
			.references(() => bankConnections.id, { onDelete: 'cascade' }),
		/** Enable Banking's account uid (changes with every new consent). */
		uid: text('uid').notNull().unique(),
		accountId: integer('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		iban: text('iban'),
		name: text('name'),
		/** Newest booking date fetched so far. */
		syncedUntil: date('synced_until')
	},
	(t) => [index('bank_connection_accounts_conn_idx').on(t.connectionId)]
);

// ---------------------------------------------------------------------------
// AI chat (phase 5.3)
// ---------------------------------------------------------------------------

export const chats = pgTable('chats', {
	id: serial('id').primaryKey(),
	title: text('title').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/** Messages in the OpenAI chat format: user, assistant (maybe with tool calls) and tool results. */
export const chatMessages = pgTable(
	'chat_messages',
	{
		id: serial('id').primaryKey(),
		chatId: integer('chat_id')
			.notNull()
			.references(() => chats.id, { onDelete: 'cascade' }),
		role: text('role').notNull(),
		content: text('content'),
		toolCalls: jsonb('tool_calls'),
		toolCallId: text('tool_call_id'),
		toolName: text('tool_name'),
		/** A tool result that was an error. */
		isError: boolean('is_error').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('chat_messages_chat_idx').on(t.chatId, t.id)]
);

// ---------------------------------------------------------------------------
// Embeddings and AI category suggestions (phase 5.4)
// ---------------------------------------------------------------------------

/** One embedding per transaction text (counterparty, description, type) and model. */
export const transactionEmbeddings = pgTable('transaction_embeddings', {
	transactionId: bigint('transaction_id', { mode: 'number' })
		.primaryKey()
		.references(() => transactions.id, { onDelete: 'cascade' }),
	model: text('model').notNull(),
	/** Hash of the text that was embedded: a changed text gets a new embedding. */
	textHash: text('text_hash').notNull(),
	embedding: vector('embedding').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * A category the language model suggests for a transaction nothing else could place. Never
 * applied by itself: shown in the review queue. Kept per text so it isn't asked again.
 */
export const aiSuggestions = pgTable('ai_suggestions', {
	transactionId: bigint('transaction_id', { mode: 'number' })
		.primaryKey()
		.references(() => transactions.id, { onDelete: 'cascade' }),
	/** null = the model didn't know. */
	categoryId: integer('category_id').references(() => categories.id, { onDelete: 'cascade' }),
	confidence: real('confidence').notNull(),
	reason: text('reason'),
	model: text('model').notNull(),
	textHash: text('text_hash').notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});
