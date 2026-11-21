CREATE TABLE "agent_active_versions" (
	"agent_id" uuid PRIMARY KEY NOT NULL,
	"agent_version_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agent_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"instructions" text NOT NULL,
	"model" text NOT NULL,
	"tool_names" text[] NOT NULL,
	"tool_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_versions_model_check" CHECK ("agent_versions"."model" in ('fast', 'strong'))
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"home_conversation_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_status_check" CHECK ("agents"."status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "orgs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_identities" (
	"person_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_identities_provider_external_id_pk" PRIMARY KEY("provider","external_id")
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "schema_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "id" uuid;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "memory" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "timers" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "timers" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "timers" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "timers" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_active_versions" ADD CONSTRAINT "agent_active_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_active_versions" ADD CONSTRAINT "agent_active_versions_agent_version_id_agent_versions_id_fk" FOREIGN KEY ("agent_version_id") REFERENCES "public"."agent_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_identities" ADD CONSTRAINT "person_identities_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_versions_agent_version_key" ON "agent_versions" USING btree ("agent_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "agents_org_slug_key" ON "agents" USING btree ("org_id","slug");--> statement-breakpoint
CREATE INDEX "person_identities_person_idx" ON "person_identities" USING btree ("person_id");