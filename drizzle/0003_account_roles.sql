CREATE TYPE "public"."account_role" AS ENUM('main', 'short_term', 'long_term', 'business', 'other');--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "role" "account_role" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "monthly_target_cents" bigint;--> statement-breakpoint
ALTER TABLE "recurring_series" ADD COLUMN "is_transfer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "out_account_id" integer;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "in_account_id" integer;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_out_account_id_accounts_id_fk" FOREIGN KEY ("out_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_in_account_id_accounts_id_fk" FOREIGN KEY ("in_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;