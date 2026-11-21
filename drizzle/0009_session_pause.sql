ALTER TABLE "sessions" DROP CONSTRAINT "sessions_status_check";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_pause_reason_check" CHECK ("sessions"."pause_reason" is null or "sessions"."pause_reason" in ('response', 'monthly'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_pause_reason_status_check" CHECK (("sessions"."pause_reason" is null) = ("sessions"."status" <> 'paused'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_status_check" CHECK ("sessions"."status" in ('active', 'awaiting_approval', 'paused', 'closed'));