-- Block Y1: an optional YouTube video on an item, kept as the video id.
-- Additive only. No existing row is changed: the new column is empty on
-- every item already there.

ALTER TABLE "items" ADD COLUMN "youtube_video_id" TEXT;
