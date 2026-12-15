-- The four foreign keys to "User" deleted the child rows with the parent.
--
-- That is what turned one mistaken statement on 2026-12-13 into the loss of
-- the subscriptions, the channel stars, the points history and the page
-- events of every user: a single DELETE FROM "User" WHERE 1=1 emptied four
-- tables at once. The cascade protects nothing here, because the application
-- never deletes a user - it disables one with "isActive = false" - so the
-- only thing the cascade does is widen the blast radius.
--
-- ON DELETE RESTRICT makes a hard delete of a user fail loudly, with the
-- rows that keep it alive, instead of quietly emptying four tables. The
-- cleanup of the children, if it is ever wanted, is then an explicit and
-- separately reviewed statement.

ALTER TABLE "Subscription" DROP CONSTRAINT IF EXISTS "Subscription_userId_fkey";
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ChannelStar" DROP CONSTRAINT IF EXISTS "ChannelStar_userId_fkey";
ALTER TABLE "ChannelStar" ADD CONSTRAINT "ChannelStar_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PointsHistory" DROP CONSTRAINT IF EXISTS "PointsHistory_userId_fkey";
ALTER TABLE "PointsHistory" ADD CONSTRAINT "PointsHistory_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PageEvent" DROP CONSTRAINT IF EXISTS "PageEvent_userId_fkey";
ALTER TABLE "PageEvent" ADD CONSTRAINT "PageEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
