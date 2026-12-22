CREATE TYPE "public"."attachment_kind" AS ENUM('receipt', 'invoice', 'certificate', 'other');--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"kind" "attachment_kind" DEFAULT 'receipt' NOT NULL,
	"transaction_id" bigint,
	"amount_cents" bigint,
	"doc_date" date,
	"merchant" text,
	"note" text,
	"tax_tag_id" integer,
	"tax_year" integer,
	"ocr_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachments_sha256_unique" UNIQUE("sha256")
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tax_tag_id_tax_tags_id_fk" FOREIGN KEY ("tax_tag_id") REFERENCES "public"."tax_tags"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachments_transaction_idx" ON "attachments" USING btree ("transaction_id");