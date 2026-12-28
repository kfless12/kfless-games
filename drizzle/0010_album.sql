CREATE TABLE "album_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"image_id" uuid NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"caption" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hidden_at" timestamp with time zone,
	"hidden_by" uuid,
	CONSTRAINT "album_photos_caption_shape" CHECK ("album_photos"."caption" is null
        or (btrim("album_photos"."caption") <> '' and char_length("album_photos"."caption") <= 120))
);
--> statement-breakpoint
ALTER TABLE "album_photos" ADD CONSTRAINT "album_photos_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "album_photos" ADD CONSTRAINT "album_photos_uploaded_by_players_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "album_photos" ADD CONSTRAINT "album_photos_hidden_by_players_id_fk" FOREIGN KEY ("hidden_by") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "album_photos_image_id_key" ON "album_photos" USING btree ("image_id");--> statement-breakpoint
CREATE INDEX "album_photos_created_at_idx" ON "album_photos" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "album_photos_uploaded_by_idx" ON "album_photos" USING btree ("uploaded_by");