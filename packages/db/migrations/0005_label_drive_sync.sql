ALTER TABLE "labels" ADD COLUMN "drive_file_id" text;--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "drive_link" text;--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "drive_original_id" text;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;