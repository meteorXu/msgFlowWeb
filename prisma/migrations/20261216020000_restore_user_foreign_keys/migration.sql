-- The foreign keys from the user tables to "User" were only ever created in
-- the production database; the migrations never added them. A database built
-- from the migrations therefore had no referential integrity at all, and the
-- 2026-12-13 cascade - the one that emptied the user tables - could not have
-- happened there. The constraints are created here, idempotently, so a fresh
-- database matches the production one.
--
-- ON DELETE CASCADE is the behaviour the schema declares and the behaviour
-- production has always had: removing a user removes their subscriptions and
-- their points history with it.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Subscription_userId_fkey'
    ) THEN
        ALTER TABLE "Subscription"
            ADD CONSTRAINT "Subscription_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PointsHistory_userId_fkey'
    ) THEN
        ALTER TABLE "PointsHistory"
            ADD CONSTRAINT "PointsHistory_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END;
$$;
