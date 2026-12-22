CREATE TABLE "reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"month" text NOT NULL,
	"content" jsonb NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"emailed_at" timestamp with time zone,
	"emailed_to" text,
	"email_error" text,
	CONSTRAINT "reports_month_unique" UNIQUE("month")
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "emailed_at" timestamp with time zone;