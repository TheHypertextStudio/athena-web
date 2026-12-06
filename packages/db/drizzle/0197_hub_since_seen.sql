-- How far each person has read "what changed for you" (GET /v1/hub/since), shared by every device
-- they use. Null until the first read, when Since covers the last day.
ALTER TABLE "hub"
ADD COLUMN "since_seen_through" timestamp;
