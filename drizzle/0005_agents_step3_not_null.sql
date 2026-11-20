DROP INDEX "events_source_source_id_key";--> statement-breakpoint
DROP INDEX "events_user_status_created_idx";--> statement-breakpoint
DROP INDEX "sessions_open_user_key";--> statement-breakpoint
ALTER TABLE "memory" DROP CONSTRAINT "memory_user_id_path_pk";--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "memory" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ALTER COLUMN "scope" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "timers" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "timers" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "timers" ALTER COLUMN "agent_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "timers" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "events_agent_source_key" ON "events" USING btree ("agent_id","source","source_id");--> statement-breakpoint
CREATE INDEX "events_inbox_status_created_idx" ON "events" USING btree ("agent_id","conversation_id","status","created_at");--> statement-breakpoint
CREATE INDEX "memory_org_idx" ON "memory" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_open_inbox_key" ON "sessions" USING btree ("agent_id","conversation_id") WHERE "sessions"."status" <> 'closed';--> statement-breakpoint
ALTER TABLE "memory" ADD CONSTRAINT "memory_scope_path_key" UNIQUE NULLS NOT DISTINCT("org_id","scope","agent_id","person_id","path");--> statement-breakpoint
ALTER TABLE "memory" ADD CONSTRAINT "memory_scope_check" CHECK ("memory"."scope" in ('org', 'agent', 'person'));--> statement-breakpoint
ALTER TABLE "memory" ADD CONSTRAINT "memory_scope_columns_check" CHECK (("memory"."scope" = 'org' and "memory"."agent_id" is null and "memory"."person_id" is null)
        or ("memory"."scope" = 'agent' and "memory"."agent_id" is not null and "memory"."person_id" is null)
        or ("memory"."scope" = 'person' and "memory"."agent_id" is not null and "memory"."person_id" is not null));