CREATE TABLE "reconcile_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"rows_checked" integer DEFAULT 0 NOT NULL,
	"cells_pulled" integer DEFAULT 0 NOT NULL,
	"rows_missing" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "reconcile_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sheet_row_links" ADD COLUMN "read_back" jsonb;--> statement-breakpoint
ALTER TABLE "sheet_row_links" ADD COLUMN "missing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sheet_row_links" ADD COLUMN "reconciled_at" timestamp with time zone;