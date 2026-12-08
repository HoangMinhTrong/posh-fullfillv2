CREATE TABLE "outbox_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_jobs_order_kind_key" UNIQUE("order_id","kind"),
	CONSTRAINT "outbox_jobs_status_check" CHECK ("outbox_jobs"."status" in ('pending', 'done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "outbox_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "color" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "garment_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "print_tech" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "design_front" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "design_back" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "mockup_front" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "mockup_back" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "variant" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "cost" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "sources" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "status" text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "ledgered_by" uuid;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD COLUMN "ledgered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "ledgered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_order_id_orders_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD CONSTRAINT "fulfillment_rows_ledgered_by_users_id_fk" FOREIGN KEY ("ledgered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD CONSTRAINT "fulfillment_rows_status_check" CHECK ("fulfillment_rows"."status" in ('draft', 'ledgered'));--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD CONSTRAINT "fulfillment_rows_cost_nonnegative" CHECK ("fulfillment_rows"."cost" >= 0);