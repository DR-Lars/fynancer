ALTER TYPE "public"."account_type" ADD VALUE 'pension';--> statement-breakpoint
CREATE TABLE "budgets" (
	"category_id" integer PRIMARY KEY NOT NULL,
	"monthly_cents" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "security_transactions" ALTER COLUMN "batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "yearly_cap_cents" bigint;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "tax_rate_pct" integer;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD COLUMN "transaction_id" bigint;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD CONSTRAINT "security_transactions_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_transactions" ADD CONSTRAINT "security_transactions_transaction_id_unique" UNIQUE("transaction_id");