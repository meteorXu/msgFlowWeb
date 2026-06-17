-- Add per-channel OCR toggle. Default true preserves existing behavior.
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "ocrEnabled" BOOLEAN NOT NULL DEFAULT true;
