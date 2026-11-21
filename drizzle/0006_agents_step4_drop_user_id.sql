ALTER TABLE "approvals" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "memory" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "outbox" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "timers" DROP COLUMN "user_id";