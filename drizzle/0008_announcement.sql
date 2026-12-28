ALTER TABLE "event_state" ADD COLUMN "announcement" text;--> statement-breakpoint
ALTER TABLE "event_state" ADD COLUMN "announcement_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_state" ADD CONSTRAINT "event_state_announcement_shape" CHECK ("event_state"."announcement" is null
        or (btrim("event_state"."announcement") <> '' and char_length("event_state"."announcement") <= 280));--> statement-breakpoint
ALTER TABLE "event_state" ADD CONSTRAINT "event_state_announcement_has_time" CHECK (("event_state"."announcement" is null) = ("event_state"."announcement_at" is null));