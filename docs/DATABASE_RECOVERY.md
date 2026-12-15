# Database recovery on the production host

The production database has three layers of protection, and each one answers a
different question:

| Layer | Question it answers | Where it lives |
|---|---|---|
| Logical dump (`pg_dump -Fc`) | "what did the database look like last night?" | `/app/backups/*.dump` |
| Base backup (`pg_basebackup`) | "what did the database look like at 03:30, byte for byte?" | `/app/backups/base-backup-*.tar.gz` |
| Write ahead log archive | "what happened after that?" | `/app/backups/wal/` |
| Statement audit (`DataAuditLog`) | "who changed it?" | the `DataAuditLog` table |

A logical dump restores to one moment in time. The base backup plus the
archived write ahead log restores to **any** moment in between, which is the
difference between "we lost the afternoon" and "we lost the afternoon".

## The disk budget

The volume is 49 GB and holds everything. The budget that was measured on
2026-12-16:

    /app/backups          2.8 GB   (dumps, base backups, deploy snapshots)
    /app/backups/wal      <= 2 GB  (trimmed hourly by rotate-wal-archive.sh)
    /app/.deploy-staging  204 MB   (five newest staged source trees)
    database              3.3 GB

The nightly dump (about 400 MB) and the base backup (about 450 MB) are the
two big writers. `take-base-backup.sh` refuses to run when the volume has less
than 2 GB free, and it keeps the last three.

## The pieces

    scripts/take-migration-dump.sh   a dump, but only on a migration day
    scripts/take-base-backup.sh      the base backup for the point in time recovery
    scripts/rotate-wal-archive.sh    trims the archived log to its budget
    scripts/wal-archive-setup.sh     prepares the archive directory
    scripts/pitr-drill.sh            restores a copy and proves that it works

The cron file installs the base backup at 03:30 and the archive trim every
hour; both run through the timestamped wrapper.

## Proving that the recovery works

A backup that has never been restored is a hypothesis, not a backup. The drill
restores the newest base backup into a scratch directory, replays the archived
log up to one minute ago, starts a second database on port 55432 and compares
the row counts with the live database. The live database is never touched and
the scratch copy is deleted afterwards.

    bash /app/msgFlowWeb/scripts/pitr-drill.sh

The drill needs about 6 GB of free disk while it runs (the base backup is
1.4 GB compressed and 3.3 GB extracted) and about ten minutes: the extraction
of a 3.3 GB data directory on this host takes minutes, not seconds.

The drill that ran on 2026-12-16 restored the database to 2026-12-16 02:15:55
and reported `User 19`, `Subscription 536`, `Message 385278`, while the live
database at that moment held `User 19`, `Subscription 536`, `Message 385283` -
five messages more, exactly the messages that arrived in the minute after the
restore point. That difference is the proof that the restore stopped at a
chosen moment and not somewhere else.

## Restoring by hand

**A logical dump** (restores the dump, loses everything after it):

    docker exec msgflow-postgres pg_dump -U msgflow -d msgflow -Fc -f /tmp/restore.dump
    docker cp msgflow-postgres:/tmp/restore.dump /app/backups/restore.dump

**To a moment in time** (the base backup plus the log):

1. Stop the application so nothing writes while the restore runs.
2. Extract `base.tar.gz` from `/app/backups/base-backup-*.tar.gz` into an
   empty data directory.
3. Write the recovery configuration:

       restore_command = 'cp /app/backups/wal/%f %p'
       recovery_target_time = '2026-12-16 09:11:00+08'
       recovery_target_action = 'promote'

4. Start the database with that directory and wait for the recovery to stop
   at the target. `restore_command` copies the segments from the archive; a
   missing segment simply makes the recovery wait.
5. Check the row counts before the application is pointed at it.

**Never** restore over the live data directory while the application is
running. The 2026-12-13 loss is documented in
[`PRODUCTION_USER_DELETION_2026-12-13.md`](PRODUCTION_USER_DELETION_2026-12-13.md).

## Who changed the data

Every `DELETE`, `UPDATE` and `TRUNCATE` on the business tables (`User`,
`Admin`, `Subscription`, `PointsHistory`, `ChannelStar`, `RegistrationCode`,
`SystemSettings`, `PageEvent`, `Channel`) writes a row into `DataAuditLog`
with the table, the operation, the row, the database role, the application
name and the statement itself. A cascade that empties a child table is
recorded as well, because the child trigger fires for every cascaded row.

    select "tableName", "operation", "rowId", "actor", "at", left("statement", 120)
    from "DataAuditLog" order by "at" desc limit 20;

The bulk tables are deliberately not audited: `SignalClassification`,
`Message` and `MessageHistory` are cleaned and rebuilt by design, and
auditing their deletions would write millions of rows for an operation that
is expected.

## The rules that keep this true

- The runtime role is `msgflow_app`, not a superuser, and it may not alter
  the schema. The migrations run with the owner connection.
- The four foreign keys to `User` (`Subscription`, `PointsHistory`,
  `ChannelStar`, `PageEvent`) exist in every database, and the deploy
  verifies them. A database without them has no referential integrity at
  all - that is how the 2026-12-13 cascade could empty the user tables.
- Every delete needs an explicit predicate, and the row it removed is written
  to the audit log before anyone can hide it.
