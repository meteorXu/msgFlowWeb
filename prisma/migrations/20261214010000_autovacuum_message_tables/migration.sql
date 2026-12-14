-- Message and MessageImage are append-heavy tables whose dead tuples were
-- allowed to reach 8-11% before autovacuum acted. The global default scale
-- factor is 20%; lowering it only for these two tables makes cleanup run while
-- the dead-tuple share is still small and keeps reads from walking bloated
-- heap pages.
--
-- This changes table storage parameters only. It does not delete data, rewrite
-- rows, or lock the tables.
ALTER TABLE "Message" SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.01
);

ALTER TABLE "MessageImage" SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.01
);
