CREATE TABLE "tax_tags" (
	"id" serial PRIMARY KEY NOT NULL,
	"system_key" text,
	"name" text NOT NULL,
	"description" text,
	"rate_pct" integer,
	"min_per_counterparty_cents" bigint,
	"yearly_cap_cents" bigint,
	"tax_code" text,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_tags_system_key_unique" UNIQUE("system_key")
);
--> statement-breakpoint
CREATE TABLE "transaction_tax_tags" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"transaction_id" bigint NOT NULL,
	"tax_tag_id" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"source" "assignment_source" NOT NULL,
	"rule_id" integer,
	"excluded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rules" ALTER COLUMN "category_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "tax_tag_id" integer;--> statement-breakpoint
ALTER TABLE "transaction_tax_tags" ADD CONSTRAINT "transaction_tax_tags_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_tax_tags" ADD CONSTRAINT "transaction_tax_tags_tax_tag_id_tax_tags_id_fk" FOREIGN KEY ("tax_tag_id") REFERENCES "public"."tax_tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_tax_tags" ADD CONSTRAINT "transaction_tax_tags_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_tax_tags_uq" ON "transaction_tax_tags" USING btree ("transaction_id","tax_tag_id");--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_tax_tag_id_tax_tags_id_fk" FOREIGN KEY ("tax_tag_id") REFERENCES "public"."tax_tags"("id") ON DELETE set null ON UPDATE no action;