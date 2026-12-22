CREATE TYPE "public"."bank_connection_status" AS ENUM('pending', 'active', 'expired', 'error');--> statement-breakpoint
CREATE TABLE "bank_connection_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"uid" text NOT NULL,
	"account_id" integer NOT NULL,
	"iban" text,
	"name" text,
	"synced_until" date,
	CONSTRAINT "bank_connection_accounts_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
CREATE TABLE "bank_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"aspsp_name" text NOT NULL,
	"aspsp_country" char(2) NOT NULL,
	"state" text NOT NULL,
	"session_id" text,
	"status" "bank_connection_status" DEFAULT 'pending' NOT NULL,
	"valid_until" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_connections_state_unique" UNIQUE("state"),
	CONSTRAINT "bank_connections_session_id_unique" UNIQUE("session_id")
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "twin_hash" text;--> statement-breakpoint
ALTER TABLE "bank_connection_accounts" ADD CONSTRAINT "bank_connection_accounts_connection_id_bank_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."bank_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_connection_accounts" ADD CONSTRAINT "bank_connection_accounts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_connection_accounts_conn_idx" ON "bank_connection_accounts" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "transactions_account_twin_idx" ON "transactions" USING btree ("account_id","twin_hash");