-- Paper-trading schema/migration reconciliation.
--
-- 1) The archived-copy anchor. Message.ingestedAt is the moment the crawler
--    shipped the message to us; the paper desk must price from that instant.
--    Archiving previously dropped the value, so an archived message had no
--    usable anchor. Copy it at archive time and keep the column nullable for
--    rows archived before this change.
ALTER TABLE "MessageHistory" ADD COLUMN IF NOT EXISTS "ingestedAt" TIMESTAMP(3);

-- 2) PaperOrder declares @@unique([signalId, code, side]) in schema.prisma but
--    the earlier migration never created the index. Without it, re-running the
--    same rule version inserts duplicate orders for one signal/stock/side.
CREATE UNIQUE INDEX IF NOT EXISTS "PaperOrder_signalId_code_side_key"
  ON "PaperOrder"("signalId", "code", "side");
