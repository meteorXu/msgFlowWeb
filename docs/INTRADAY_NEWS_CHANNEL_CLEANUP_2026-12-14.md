# Intraday News-Channel Cleanup - 2026-12-14

## Incident

Production `/intraday` showed messages from `即时消息合集`. The channel is a
news feed (`category = "news"`), not a regular KOL channel, so its messages
must never enter the signal ledger, paper desk, or intraday digest.

Production identifiers:

| Field | Value |
| --- | --- |
| Channel ID | `cmv9mib4q00jt2dc2pnmpccow` |
| Name | `即时消息合集` |
| Category | `news` |
| Scope result | outside KOL trading-signal scope |

The raw channel and its raw messages were intentionally preserved. Only derived
trading/digest state was removed.

## Root cause

The signal ledger scope is:

```text
isActive = TRUE AND isListed = TRUE AND category IS NULL
```

Most ingest, recovery, execution, and read paths already applied that predicate.
Two bulk classification enqueue paths still accepted arbitrary channel IDs:
OCR text propagation and OCR orphan cleanup. A news channel could therefore be
re-enqueued after it had stopped being processed through the normal ingest path.

This is a boundary problem, not a classifier vocabulary problem. Filtering only
at the UI or after classification leaves derived paper and classification rows
behind. The scope check must exist at the database enqueue boundary as well.

## Backup and restore proof

Before deleting production rows:

- Backup: `/app/backups/msgflow_pre_intraday_news_cleanup_20261214_224423.dump`
- Size: approximately 428 MB
- SHA-256: `07ab37074d11eba3200101f7f96ffc6b777ce1df0bed3a7bcb5e4ef2db9565d5`
- Isolated restore database: `msgflow_restore_intraday_20261214`
- Restore completed with `pg_restore --exit-on-error`.
- The restored database was queried for the target rows and global user/subscription
  invariants before the production delete.

The SQL used for the production cleanup is recorded in
`E:/msgflow/_diag/intraday_cleanup_preflight.sql` and
`E:/msgflow/_diag/intraday_cleanup_delete.sql`.

## Production cleanup

The cleanup used one exact predicate:

```text
"channelId" = 'cmv9mib4q00jt2dc2pnmpccow'
```

It ran in a transaction after locking the affected derived tables in
`SHARE ROW EXCLUSIVE` mode. Deleted row counts:

| Derived table | Rows deleted |
| --- | ---: |
| `SignalClassification` | 31,172 |
| `SignalClassificationTask` | 624 |
| `PaperSignal` | 64 |
| `PaperOrder` | 81 |
| `PaperRejectedSignal` | 4,740 |
| `PaperLot` | 22 |
| `PaperTrade` | 2 |
| `PaperPosition` | 18 |
| `PaperNav` | 65 |
| `PaperScore` | 2 |
| `PaperRebuildJob` | 1 |

Dirty settings removed in the same operation:

- `channel_digest_channel:intraday:即时消息合集`
- `channel_digest_intraday`

The empty `ChannelSessionArchive` row for the target date was preserved because
its payload contains no channel, signal, or digest data.

### Raw-data invariants

The cleanup did not delete any `Channel`, `Message`, `MessageHistory`, `User`,
or `Subscription` rows.

Verified after cleanup:

| Check | Result |
| --- | ---: |
| Raw `Message` rows for target channel | 31,227 |
| Raw `MessageHistory` rows for target channel | 0 |
| Users | 19 |
| Subscriptions | 534 |
| Orphan subscriptions | 0 |
| Active KOL channels | 96 |
| Total signal ledger rows | 699,741 |

All eleven target-channel derived counts returned `0`:

```text
SignalClassification
SignalClassificationTask
PaperSignal
PaperOrder
PaperRejectedSignal
PaperLot
PaperTrade
PaperPosition
PaperNav
PaperScore
PaperRebuildJob
```

The target-channel `SignalClassificationTask` count remained zero after a worker
interval, proving that cleanup did not immediately recreate the dirty work.

## Code guard

Local change in `src/lib/signal-ledger-catchup.ts` changes bulk enqueue from a
plain `INSERT ... VALUES` to `INSERT ... SELECT ... WHERE EXISTS` against the
referenced `Channel`:

```sql
WHERE EXISTS (
  SELECT 1
  FROM "Channel" AS channel
  WHERE channel.id = input."channelId"
    AND channel."isActive" = TRUE
    AND channel."isListed" = TRUE
    AND channel.category IS NULL
)
```

This protects OCR propagation, orphan cleanup, and future callers even when one
of them does not perform its own channel lookup.

Validation against the isolated restore database:

- A `category = "news"` target-channel input was filtered out.
- A regular KOL channel input was inserted.
- The transaction ended with `ROLLBACK`; no probe row remains.
- The SQL completed with `ON_ERROR_STOP=1`.

The corresponding test is in
`tests/business/signal-ledger-catchup.test.ts`.

## Regenerated intraday digest

After deleting the dirty digest, the clean digest was regenerated through:

```text
/api/cron/channel-digest?kind=intraday&force=1
```

Persisted result:

| Field | Value |
| --- | --- |
| Model | `MiniMax-M3.1-Flash` |
| Source count | 19 |
| Points | 10 |
| Noise IDs | 12 |
| Updated at | `2026-12-14T15:30:17.603Z` |
| Contains target channel name | No |
| Contains target channel ID | No |
| Per-channel dirty intraday setting count | 0 |

## Final stale-setting verification

At the first post-cleanup check, one per-channel plan digest setting remained:

```text
channel_digest_channel:plan:即时消息合集
```

It was a separate plan digest and was not part of the targeted intraday
deletion. The normal digest refresh later removed it as a stale per-channel
entry. The final production check returned 0 rows for this setting, so no
target-channel digest cache remains. No manual restoration of that cache is
warranted.

## Rollback

To recover the pre-cleanup state:

1. Restore `/app/backups/msgflow_pre_intraday_news_cleanup_20261214_224423.dump`
   into a fresh database, never directly over production.
2. Verify the dump SHA-256 and the user/subscription invariants.
3. Recreate only the affected derived rows or the affected settings from the
   restored database.
4. Do not copy back the target raw channel/messages unless a separate raw-data
   rollback is explicitly required.

A broad restore over production is not an accepted rollback because it can
reintroduce the unrelated user/subscription incident state.

## Deployment verification - 2026-12-15

The guard was committed as `5b4bed06a7a23afa351789936b314ecd049b2a42`.
The final documentation state is `5f7ceec4e13619bfcaa4afe81ec35da0ecea510e`
and was deployed through GitHub Actions run `49329914503`.

The workflow gate passed migrations, schema verification, typecheck, lint, and
the full business-test suite. The deploy job passed image build, transfer,
staging, deploy, and production verification.

Verified after deployment:

| Check | Result |
| --- | --- |
| `/app/msgFlowWeb/.deployed_commit` | `5f7ceec4e13619bfcaa4afe81ec35da0ecea510e` |
| `msgflow-web` status | `running` / `healthy` |
| Running image equals loaded image | Yes |
| `/api/health` | `{"status":"ok","db":"up"}` |
| Anonymous `/intraday` request | 307 to `/login` (expected auth guard) |
| Authenticated page path | Server-component render verified by deployment job |
| `/intraday` server-component error | None |
| `/intraday` contains target channel name/ID | No |
| All eleven target-channel derived tables | 0 |
| Target-channel raw messages | 31,238 (collection continues normally) |
| Intraday digest | `MiniMax-M3.1-Flash`, 19 sources, 10 points |
| Digest contains target channel name/ID | No |
| Users / subscriptions / orphan subscriptions | 19 / 534 / 0 |
| Active KOL channels | 96 |
