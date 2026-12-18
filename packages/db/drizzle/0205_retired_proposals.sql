ALTER TYPE "public"."approval_status" ADD VALUE IF NOT EXISTS 'superseded';--> statement-breakpoint
ALTER TYPE "public"."approval_status" ADD VALUE IF NOT EXISTS 'expired';
