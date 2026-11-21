ALTER TABLE "agents" DROP CONSTRAINT "agents_status_check";--> statement-breakpoint
ALTER TABLE "agent_versions" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_versions" ALTER COLUMN "description" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_status_check" CHECK ("agents"."status" in ('active', 'disabled', 'archived'));