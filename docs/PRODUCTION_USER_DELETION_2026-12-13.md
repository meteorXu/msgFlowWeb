# Production user and subscription deletion incident (2026-12-13)

## Executive summary

On 2026-12-13 at 21:51:41 CST, production PostgreSQL executed an unconditional
statement:

```sql
DELETE FROM "public"."User" WHERE 1=1
```

This was the root cause of the incident. The statement deleted user rows, and
PostgreSQL cascaded the deletion into subscriptions, channel stars, and page events.
It was not a normal application login failure, subscription-cancellation path, Prisma
migration, or seed action.

The direct database action and cascade path are proven. The logs also place the SQL
inside a remote root SSH session. They do not contain enough evidence to identify the
human or automation that typed or wrapped the command, so this report does not
attribute the incident to a named operator.

The unresolved part is attribution, not causality. The evidence establishes what
deleted the data and why subscriptions disappeared; it does not establish who issued
the command.

Production data has been restored. The current verified state is:

- `User`: 19 rows
- `Subscription`: 534 rows
- Orphan subscriptions: 0
- The 18 real users and all 530 `(userId, channelId)` subscriptions present in the
  2026-12-09 audit snapshot are present.
- `oliverchan` was restored.
- The `admin` role for `qinshihuang` and `js11` was restored.
- The four additional subscriptions belong to an acceptance-test user.

This document is mandatory reading before production database work or deployment.

## Evidence

### PostgreSQL statement evidence

The production PostgreSQL and SSH log excerpts reviewed during the incident
investigation contain:

```text
2026-12-13 21:51:41.528 CST [267016]
LOG: duration: 758.645 ms
execute s0: DELETE FROM "public"."User" WHERE 1=1
```

This proves that an authenticated database session executed an unqualified delete
against the entire `User` table. The `s0` label means PostgreSQL executed a prepared
statement; it does not identify which application or shell command prepared it.

### SSH timeline evidence

The SSH log shows:

| Time (CST) | Event |
| --- | --- |
| 21:51:37 | A root SSH session from `14.155.104.73:25935` was established |
| 21:51:41 | PostgreSQL executed `DELETE FROM "public"."User" WHERE 1=1` |
| 21:51:42 | That SSH session closed |
| 21:51:50 | The same source IP opened another SSH session, which was reset |

The close timing is consistent with an interactive maintenance command or a short
remote wrapper executing the SQL. The source IP may be NAT, VPN, proxy, or shared
infrastructure and therefore is not proof of a person's identity.

### Why the investigation stops here

The following evidence was unavailable or insufficient:

- Server `.bash_history` was stale and did not identify the command.
- No `auditd` command/session record tied a process to the SQL.
- No `.psql_history` record was available.
- PostgreSQL did not have complete statement/session auditing enabled.
- There was no proven WAL/PITR or audit records that could reconstruct a shell-to-SQL
  chain after the fact.

Do not upgrade these limits into a claim that a specific person, GitHub workflow, or
application request caused the deletion. The defensible conclusion is: an external
root-level maintenance session with database access is the high-confidence exposure
path; the exact operator identity is unproven.

## Cascade mechanism

The production database had these actual foreign keys:

```text
Subscription_userId_fkey | "Subscription" | "User" | c
ChannelStar_userId_fkey  | "ChannelStar" | "User" | c
PageEvent_userId_fkey    | "PageEvent" | "User" | c
```

Here `c` means `ON DELETE CASCADE`. Deleting a `User` row therefore deleted all
dependent subscription, channel-star, and page-event rows. This explains why the
subscription relationship disappeared even though no separate
`DELETE FROM "Subscription"` statement was the originating action.

### Schema drift warning

The current repository migration history creates cascade foreign keys for
`ChannelStar.userId` and `PageEvent.userId`, and `schema.prisma` declares a cascade
relationship for `Subscription.userId`. However, the migration snapshot examined does
not contain the SQL that created `Subscription_userId_fkey` in production.

This is historical schema drift: the production constraint is real, but its origin is
not fully represented by the current migration chain. Before any destructive database
operation, inspect the live catalog with the read-only SQL below. Do not infer cascade
behavior only from migration files or ORM declarations.

## What is ruled out

The current repository, committed deployment workflow, and local deployment
helpers were checked:

- `prisma/seed.ts` upserts only the `Admin` table. It does not delete `User` rows.
- `prisma migrate deploy` and `prisma migrate status` do not issue an unqualified
  user deletion by themselves.
- The checked Web source search and either version of `.github/workflows/deploy.yml`
  contain no `prisma.user.deleteMany({})`, `DELETE FROM "User"`, or
  `TRUNCATE "User"` path. This scopes the result to reviewed code; it does not rule
  out an unreviewed local script or an interactive command that was not retained.
- A normal login or subscription cancellation deletes at most an explicitly scoped
  user/bookmark/subscription relation and cannot delete the whole `User` table.
- The production log's exact SQL is an external, unconditional maintenance-style
  statement, not a migration or application request.

This rules out the normal code and deployment pipeline as the originating command.
It does not prove which privileged maintenance session issued it.

The committed Web deployment workflow was also checked as a separate risk path. It stages a
source snapshot, loads a prebuilt image, runs `prisma migrate deploy` and
`prisma migrate status`, recreates the app, installs cron state, and verifies container
health, image identity, and public HTTP responses. Current and committed versions of
`.github/workflows/deploy.yml` contain no unconditional `User` deletion. However, the
pipeline does not create a database backup immediately before migration and does not
gate on user, subscription, orphan, or admin counts. A deletion could therefore be
detected by neither the deploy job nor its health check. These missing gates are a
release risk even though they are not the source of the 2026-12-13 SQL.

## Contributing conditions

1. Production maintenance used a root SSH path with direct database access.
2. The application database account had more privilege than the Web runtime needed.
   A least-privilege runtime account would not be able to delete the user table or
   bypass normal safeguards.
3. Destructive SQL had no automatic guard requiring an explicit primary-key or
   tenant predicate.
4. There was no independent database statement audit identifying the database user,
   remote address, application name, and transaction for each statement.
5. The live schema had constraints that were not fully reproducible from the
   repository migration history. This made cascade impact easier to under-estimate.
6. Deployment verification checked health but did not gate on business invariants
   such as user count, subscription count, and orphan count.

## Recovery record

Recovery evidence and backups:

```text
/app/backups/user-restore-audit-20261213/before_User_Subscription.sql
/app/backups/User_before_restore_20261213.tsv
/app/backups/Subscription_before_restore_20261213.tsv
```

Audit databases:

```text
msgflow_user_audit_1209
msgflow_restore_audit_20261213
```

Local audit files:

```text
E:\msgflow\_diag\subscription_audit\
```

The local `sub_prod.tsv` file is a dated snapshot and must not be treated as the
current production source of truth. Re-query production before making another data
change.

## Confirmed remaining gaps (audit of 2026-12-15)

Two child tables of the deleted users were never part of the recovery. Their
exact loss was measured on 2026-12-15 against the surviving backups.

### PageEvent

Every row of 2026-12-09 .. 2026-12-12 is gone:

| day | rows now | successful `POST /api/track` in nginx |
| --- | --- | --- |
| 2026-12-07 | 458 | 174 |
| 2026-12-08 | 475 | 210 |
| 2026-12-09 | 0 | 256 |
| 2026-12-10 | 0 | 156 |
| 2026-12-11 | 0 | 178 |
| 2026-12-12 | 0 | 10 |
| 2026-12-13 | 55 | 39 |
| 2026-12-14 | 292 | 164 |

Neighbouring days hold 1.4 to 2.4 rows per successful tracking request
(2026-12-07: 174 requests, 458 rows), so the four empty days held roughly a
thousand events that were written and then removed together with the users.

No backup holds them:

- `msgflow_before_paper_rebuild_20261203_043809.dump` ends at 2026-12-02.
- `msgflow_pre_intraday_news_cleanup_20261214_224423.dump` holds only the
  2026-12-13 and 2026-12-14 rows.
- `pre-user-recovery-20261215.dump` matches the live table row for row.
- The `dec09_audit` snapshot carried inside those dumps stops at 2026-12-08.

**Unrecoverable.** The 2026-12-09 .. 2026-12-12 page-view events are gone.

### PointsHistory

Points are awarded on registration, invitation, subscription and refund, so the
table is sparse by nature. The gap is proven by the balances instead of by the
traffic: five users carry a balance larger than the sum of their history, and
none of them has a row between 2026-12-09 and 2026-12-13.

| user | balance | history sum | missing |
| --- | --- | --- | --- |
| 103451559@qq.com | 79022 | 72573 | 6449 |
| 1079330867@qq.com | 6140 | 2601 | 3539 |
| hejun5817@163.com | 10531 | 8931 | 1600 |
| ccsun7758@126.com | 41112 | 39672 | 1440 |
| codex-acceptance-20261213@local.invalid | 50 | 0 | 50 |

That is 13,078 points of history without a ledger row. The same backup audit
applies: `pre-user-recovery-20261215.dump` carries the same 824 dated rows as
the live table, and the 2026-12-14 dump holds only four, all dated 2026-12-14.

**Unrecoverable.** The 2026-12-09 .. 2026-12-13 points ledger is gone. The
balances are correct, only the audit trail is missing.

### The recovery itself lost nothing

Both tables were compared against the pre-recovery dump row by row: the live
`PageEvent` table matches `pre-user-recovery-20261215.dump` exactly for every
date, and `PointsHistory` differs only by the single row written after that
dump was taken. The loss happened in the 2026-12-13 cascade, not in the
2026-12-15 recovery, and no further write is required to "repair" these tables.

### Read-only SQL for the next audit

```sql
-- rows per day of the tracking table
SELECT to_char("createdAt", 'YYYY-MM-DD') AS day, count(*)
FROM "PageEvent" GROUP BY 1 ORDER BY 1;

-- balances that no longer have a matching history
SELECT u.email, u.points AS balance, coalesce(sum(h.amount), 0) AS history_sum
FROM "User" u
LEFT JOIN "PointsHistory" h ON h."userId" = u.id
GROUP BY u.id, u.email, u.points
HAVING u.points - coalesce(sum(h.amount), 0) <> 0;

-- what a backup holds for one table (pg_restore lives in the container)
docker exec -i msgflow-postgres pg_restore -a -t PageEvent -f - < /app/backups/pre-user-recovery-20261215.dump
```

## Mandatory controls before production work

### Database roles

- The Web application runtime must not connect as a PostgreSQL superuser.
- Use separate roles for application runtime, migrations, backups, and read-only
  investigation.
- The runtime role should have only the `SELECT`, `INSERT`, `UPDATE`, and narrowly
  scoped `DELETE` permissions required by the application.
- The migration role should be used only during a controlled deployment and should
  not be available to the Web container for ordinary request traffic.
- Direct database maintenance should use a named account with audited `sudo` or a
  break-glass procedure, not an unaudited shared root interactive shell.

### Deletion guard

Before any `DELETE`, `TRUNCATE`, Prisma `deleteMany`, or cleanup script:

1. Confirm `current_database()`, `current_user`, connection address, and target
   environment in the same database session.
2. Produce a fresh timestamped backup after the change is approved. Validate custom or
   tar backups with `pg_restore --list` and confirm the expected tables are listed.
   Restore plain SQL backups into an isolated temporary database and query the expected
   tables; `pg_restore --list` cannot validate a plain SQL file. A successful `pg_dump`
   exit code alone is not a verified restore point.
3. Run a count and sample query for the exact predicate. Record the counts and IDs.
4. Require a bounded predicate such as an explicit primary key, a reviewed ID list,
   or a tenant/channel scope. `WHERE 1=1`, empty predicates, and broad text searches
   are forbidden.
5. Inspect live foreign keys and cascade behavior with `pg_constraint`.
6. Execute inside a transaction where the data volume permits it. Inspect affected
   rows and cascaded counts before commit.
7. Read back the surviving and deleted counts after commit. A command exit code alone
   is not verification.

For core identity data, prefer soft delete or `ON DELETE RESTRICT` on production
references. A separate, reviewed purge job can then remove eligible accounts and
dependent rows explicitly. Do not rely on cascade as an unreviewed account-deletion
mechanism.

### Deployment gate

Every Web deployment must record before/after business invariants:

- `User` count
- `Subscription` count
- Orphan subscriptions count
- Active admin count
- The actual foreign-key definitions for `Subscription`, `ChannelStar`, and
  `PageEvent`
- A successful login smoke test and health check

Any unexpected decrease in users or subscriptions, any new orphan subscription, or a
missing expected cascade/restrict constraint must halt the release. Counts must not be
used as a substitute for an application login and content-access test.

Before running `prisma migrate deploy` in production, take and verify a fresh database
backup when the migration contains data deletion, table rebuilds, constraint changes,
or any operation whose rollback is not a simple code redeploy. Treat the migration's
schema changes and the production catalog as two separate evidence sources.

### Audit and recovery

- Enable PostgreSQL session and statement audit logging with `pgaudit`, including
  the database user, remote address, application name, statement, and transaction ID.
- Retain SSH authentication, session, and command audit records.
- Enable WAL archiving/PITR or an equivalent tested recovery path. An untested backup
  is not a recovery capability.
- Alert on unqualified `DELETE`, `TRUNCATE`, `DROP`, superuser connects, and unusual
  user/subscription count changes.
- Keep the incident backup paths immutable until a second recovery test proves that
  the restored relationships and permissions survive a fresh login.

## Read-only verification SQL

Run these checks in the production database container, using a read-only account when
possible. They do not change data.

```sql
SELECT current_database(), current_user, inet_server_addr(), inet_server_port();

SELECT conname, conrelid::regclass AS child_table,
       confrelid::regclass AS parent_table, confdeltype
FROM pg_constraint
WHERE contype = 'f'
  AND conrelid IN ('"Subscription"'::regclass,
                   '"ChannelStar"'::regclass,
                   '"PageEvent"'::regclass)
ORDER BY child_table, conname;

SELECT
  (SELECT count(*) FROM "User") AS users,
  (SELECT count(*) FROM "Subscription") AS subscriptions,
  (SELECT count(*) FROM "Subscription" s
    LEFT JOIN "User" u ON u.id = s."userId"
    WHERE u.id IS NULL) AS orphan_subscriptions,
  (SELECT count(*) FROM "User" WHERE role = 'admin') AS admin_users;
```

The production foreign-key query must show `confdeltype = 'c'` for cascade or `'r'`
for restrict. Do not assume either value from source code alone.

## Incident response checklist

If a similar event occurs:

1. Stop destructive maintenance activity and preserve logs before restarting
   containers or rotating credentials.
2. Identify the exact database, statement, timestamp, database user, client address,
   and transaction ID.
3. Save an affected-row sample and a fresh backup; do not delete evidence to "clean
   up" the incident.
4. Restore into an isolated audit database first and compare user IDs, subscription
   pairs, roles, and expected additions.
5. Restore production only with a reviewed predicate and a rollback plan.
6. Verify login, subscription access, admin roles, orphan counts, and the original
   public pages before declaring recovery complete.
7. Add the missing audit or gate before the next deployment.

## Incident ownership boundary

The technical cause is an unconditional user deletion executed from a privileged
remote maintenance session, with cascade into subscription-related data. The exact
actor and wrapper command remain unproven because the necessary audit evidence was
not captured. Future incidents should be investigated with the same distinction:
prove the database action and exposure path, but do not present an IP address or a
plausible SSH session as a confirmed identity.
