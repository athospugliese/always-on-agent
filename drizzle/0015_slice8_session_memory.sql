ALTER TABLE "agent_versions" ADD COLUMN "limits" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', path || ' ' || content)) STORED;--> statement-breakpoint
ALTER TABLE "pending_memory_writes" ADD COLUMN "expected_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "event_kind" text DEFAULT 'timer.due' NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "first_reply_ms" integer;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "kind" text DEFAULT 'item' NOT NULL;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "covers_through_seq" bigint;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "checkpoint" jsonb;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (jsonb_to_tsvector('simple', item, '["string"]')) STORED;--> statement-breakpoint
CREATE INDEX "memory_search_idx" ON "memory" USING gin ("search");--> statement-breakpoint
CREATE INDEX "session_items_search_idx" ON "session_items" USING gin ("search");--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_event_kind_check" CHECK ("routines"."event_kind" in ('timer.due', 'memory.dream'));--> statement-breakpoint
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_kind_check" CHECK ("session_items"."kind" in ('item', 'summary'));--> statement-breakpoint
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_summary_check" CHECK (("session_items"."kind" = 'summary') = ("session_items"."covers_through_seq" is not null));