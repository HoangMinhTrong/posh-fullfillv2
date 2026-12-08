CREATE TABLE "fulfillment_rows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"item_no" integer NOT NULL,
	"title" text NOT NULL,
	"size" text NOT NULL,
	"price" numeric(10, 2),
	"image" text,
	"image_back" text,
	"sides" smallint,
	"earning" numeric(10, 2),
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fulfillment_rows_order_item_key" UNIQUE("order_id","item_no"),
	CONSTRAINT "fulfillment_rows_item_no_positive" CHECK ("fulfillment_rows"."item_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shop" text NOT NULL,
	"batch_date" date NOT NULL,
	"file_name" text NOT NULL,
	"file_hash" text NOT NULL,
	"ext_version" text,
	"error" text,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"imported_by" uuid NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scanned_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_batches_shop_date_key" UNIQUE("shop","batch_date")
);
--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "orders" (
	"order_id" text PRIMARY KEY NOT NULL,
	"batch_id" uuid NOT NULL,
	"shop" text NOT NULL,
	"buyer" text NOT NULL,
	"title" text NOT NULL,
	"order_date" date,
	"price" numeric(10, 2),
	"earning" numeric(10, 2),
	"item_count" smallint NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD CONSTRAINT "fulfillment_rows_order_id_orders_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_rows" ADD CONSTRAINT "fulfillment_rows_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_scanned_by_users_id_fk" FOREIGN KEY ("scanned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_batch_id_idx" ON "orders" USING btree ("batch_id");