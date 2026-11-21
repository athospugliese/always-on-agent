CREATE TABLE "run_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"agent_version_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"origin_event_id" uuid,
	"model" text NOT NULL,
	"model_calls" integer NOT NULL,
	"input_tokens" integer NOT NULL,
	"cached_input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"cost_usd" numeric(14, 8) NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_usage_outcome_check" CHECK ("run_usage"."outcome" in ('completed', 'deferred', 'paused', 'stopped', 'retry', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "run_usage_agent_created_idx" ON "run_usage" USING btree ("agent_id","created_at");