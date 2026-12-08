CREATE TYPE "public"."recurring_interval" AS ENUM('weekly', 'monthly', 'quarterly', 'yearly');--> statement-breakpoint
CREATE TYPE "public"."recurring_status" AS ENUM('active', 'late', 'ended');--> statement-breakpoint
CREATE TABLE "position_snapshots" (
	"account_id" integer NOT NULL,
	"security_id" integer NOT NULL,
	"date" date NOT NULL,
	"batch_id" integer NOT NULL,
	"quantity" numeric(20, 8) NOT NULL,
	"average_price" numeric(20, 8),
	"last_price" numeric(20, 8),
	"cost_cents" bigint,
	"market_value_cents" bigint NOT NULL,
	CONSTRAINT "position_snapshots_account_id_security_id_date_pk" PRIMARY KEY("account_id","security_id","date")
);
--> statement-breakpoint
CREATE TABLE "recurring_dismissals" (
	"key" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recurring_occurrences" (
	"series_id" integer NOT NULL,
	"transaction_id" bigint NOT NULL,
	CONSTRAINT "recurring_occurrences_series_id_transaction_id_pk" PRIMARY KEY("series_id","transaction_id")
);
--> statement-breakpoint
CREATE TABLE "recurring_series" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"account_id" integer NOT NULL,
	"direction" text NOT NULL,
	"label" text NOT NULL,
	"counterparty_iban" text,
	"interval" "recurring_interval" NOT NULL,
	"last_amount_cents" bigint NOT NULL,
	"previous_amount_cents" bigint,
	"average_amount_cents" bigint NOT NULL,
	"yearly_cents" bigint NOT NULL,
	"occurrences" integer NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"next_date" date NOT NULL,
	"status" "recurring_status" NOT NULL,
	"category_id" integer,
	CONSTRAINT "recurring_series_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "securities" (
	"id" serial PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"type" text,
	"currency" char(3) DEFAULT 'EUR' NOT NULL,
	CONSTRAINT "securities_symbol_unique" UNIQUE("symbol")
);
--> statement-breakpoint
CREATE TABLE "security_transactions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_id" integer NOT NULL,
	"security_id" integer NOT NULL,
	"batch_id" integer NOT NULL,
	"date" date NOT NULL,
	"value_date" date,
	"type" text NOT NULL,
	"quantity" numeric(20, 8) NOT NULL,
	"price" numeric(20, 8),
	"fx_rate" numeric(20, 8),
	"amount_cents" bigint NOT NULL,
	"dedup_hash" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_occurrences" ADD CONSTRAINT "recurring_occurrences_series_id_recurring_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."recurring_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_occurrences" ADD CONSTRAINT "recurring_occurrences_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_series" ADD CONSTRAINT "recurring_series_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_series" ADD CONSTRAINT "recurring_series_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD CONSTRAINT "security_transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD CONSTRAINT "security_transactions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD CONSTRAINT "security_transactions_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recurring_series_account_idx" ON "recurring_series" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "security_transactions_dedup_uq" ON "security_transactions" USING btree ("account_id","dedup_hash");