CREATE TABLE "pending_memory_writes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"agent_id" uuid,
	"person_id" uuid,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "pending_memory_writes_scope_check" CHECK ("pending_memory_writes"."scope" in ('org', 'agent', 'person')),
	CONSTRAINT "pending_memory_writes_status_check" CHECK ("pending_memory_writes"."status" in ('pending', 'applied', 'discarded'))
);
--> statement-breakpoint
CREATE TABLE "routine_alerts" (
	"routine_id" uuid NOT NULL,
	"occurrence_due_at" timestamp with time zone NOT NULL,
	"alerted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_alerts_routine_id_occurrence_due_at_pk" PRIMARY KEY("routine_id","occurrence_due_at")
);
--> statement-breakpoint
CREATE TABLE "routines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"owner_person_id" uuid NOT NULL,
	"rrule" text NOT NULL,
	"timezone" text,
	"initial_message" text NOT NULL,
	"reply_to" jsonb NOT NULL,
	"alert_to" jsonb,
	"budget_usd" numeric(14, 8),
	"max_duration_ms" integer,
	"memory_access" jsonb NOT NULL,
	"required_files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allowed_tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"allowed_destinations" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routines_status_check" CHECK ("routines"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "stop_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"agent_id" uuid,
	"event_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_status_check";--> statement-breakpoint
ALTER TABLE "run_usage" DROP CONSTRAINT "run_usage_outcome_check";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "control_intent" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "classified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "controls_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "controls_changed_by" uuid;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "notify_on_failure" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "cuts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "initiator_kind" text;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "initiator_id" uuid;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "routine_id" uuid;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "occurrence_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "timers" ADD COLUMN "routine_id" uuid;--> statement-breakpoint
ALTER TABLE "routine_alerts" ADD CONSTRAINT "routine_alerts_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_owner_person_id_people_id_fk" FOREIGN KEY ("owner_person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pending_memory_writes_run_idx" ON "pending_memory_writes" USING btree ("run_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "routines_org_slug_key" ON "routines" USING btree ("org_id","slug");--> statement-breakpoint
CREATE INDEX "stop_requests_open_idx" ON "stop_requests" USING btree ("conversation_id") WHERE "stop_requests"."consumed_at" is null;--> statement-breakpoint
ALTER TABLE "timers" ADD CONSTRAINT "timers_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_usage_routine_created_idx" ON "run_usage" USING btree ("routine_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "timers_routine_key" ON "timers" USING btree ("routine_id") WHERE "timers"."routine_id" is not null;--> statement-breakpoint
UPDATE "run_usage" SET "outcome" = CASE WHEN EXISTS (SELECT 1 FROM "outbox" WHERE "outbox"."run_id" = "run_usage"."run_id") THEN 'sent' ELSE 'silent' END WHERE "outcome" = 'completed';--> statement-breakpoint
UPDATE "run_usage" SET "initiator_kind" = CASE (SELECT "events"."kind" FROM "events" WHERE "events"."id" = "run_usage"."origin_event_id") WHEN 'timer.due' THEN 'routine' WHEN 'message.received' THEN 'person' WHEN 'approval.decided' THEN 'person' ELSE 'system' END, "initiator_id" = (SELECT "events"."person_id" FROM "events" WHERE "events"."id" = "run_usage"."origin_event_id");--> statement-breakpoint
ALTER TABLE "run_usage" ALTER COLUMN "initiator_kind" SET NOT NULL;--> statement-breakpoint
UPDATE "events" SET "classified_at" = "created_at", "control_intent" = 'none' WHERE "kind" = 'message.received';--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_control_intent_check" CHECK ("events"."control_intent" is null or "events"."control_intent" in ('none', 'stop', 'continue', 'pause_all', 'resume_all', 'pause_agent', 'resume_agent', 'read_only_on', 'read_only_off'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_status_check" CHECK ("events"."status" in ('pending', 'processing', 'done', 'failed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_initiator_kind_check" CHECK ("run_usage"."initiator_kind" in ('person', 'routine', 'handoff', 'system'));--> statement-breakpoint
ALTER TABLE "run_usage" ADD CONSTRAINT "run_usage_outcome_check" CHECK ("run_usage"."outcome" in ('sent', 'silent', 'deferred', 'paused', 'stopped', 'retry', 'failed'));