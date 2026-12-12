CREATE TABLE "sheet_row_links" (
	"row_id" uuid PRIMARY KEY NOT NULL,
	"sheet_id" text NOT NULL,
	"tab" text NOT NULL,
	"sheet_row" integer NOT NULL,
	"values" jsonb NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sheet_row_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_leases" (
	"name" text PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sync_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sheet_row_links" ADD CONSTRAINT "sheet_row_links_row_id_fulfillment_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."fulfillment_rows"("id") ON DELETE no action ON UPDATE no action;