# Production Performance Re-audit 2026-12-13 (after DB cleanup)

> **Second-pass addendum (15:30-15:55 CST).** A deeper read of the call graph
> found one more fact that the first pass missed, and it changes the shape of the
> fix: `defaultLoadMessages()` already reads `action IN ('buy','sell')` from the
> ledger, and `resolveLedgerDecisions()` then re-reads the *same* ledger for the
> same ids. The P0-B fix is therefore not "add three equalities to a needed query"
> but "stop issuing the duplicate query at all". The equalities remain a cheap
> guard on the override path. Details in Finding B2.

Scope: production `43.133.197.160` at 2026-12-13 15:00-15:40 CST. Every number
below was measured in this pass with psql `EXPLAIN (ANALYZE, BUFFERS)`,
`pg_stat_*`, docker logs, or `journalctl`. No guesswork. A second review at
15:40 re-ran the slow log, the scan counters and the replay-shaped EXPLAINs and
corrected two earlier overstatements; those corrections are marked.

Host: 2 vCPU, 1941 MB RAM, swap 6143 MB (1888 MB in use), load 1.82 / 2.38 /
2.45. `some avg10` CPU pressure 16 %, memory pressure 0.1 %. Postgres container
197 MB, web 432 MB, redis 9 MB. Only 3 containers run; collector is a systemd
service (`msgflow-dynamic-worker`), not a container.

## The headline: the read path is fine; the *rebuild* path is the bottleneck

Earlier work killed the 4.4 GB dead ledger and the 187-billion-row OCR scans.
Those fixes hold: DB is 3382 MB, cache hit 96.04 %, no lock waits, 11 idle
connections, `/recap` 30-70 ms, ledger page read 137 ms for a 3-day window.

What remains is not "Postgres is slow". It is two coupled facts: **every newly
classified message, including noise, forces a full 90-day paper-desk replay of
its whole channel**, and **that replay's ledger lookup throws away the channel,
source table and context it already knows**, so it seq-scans all 419k v15 rows
twice. The scan counters make the second fact measurable on its own: 92.3 % of
all `SignalClassification` row reads are sequential scans (477 million rows).

## Finding A (P0): every message — including resolved-as-noise — triggers a 90-day rebuild

Code chain, verified in the current tree:

- `src/lib/signal-ledger-catchup.ts:550-559` calls `enqueuePaperRebuild()` for
  every completed classification task, with no `action` filter. The comment
  calls the ledger write "the visibility boundary", but an `unresolved` row is
  not a decision that changes the paper ledger.
- `src/lib/paper-rebuild-jobs.ts:129-148` upserts on `channelId` and bumps
  `requestVersion` unconditionally, resets status to `pending`.
- `src/lib/paper-rebuild-jobs.ts:475-490` calls `runPaperDesk` with
  `paperStart = asOf - 90d`, `fullRebuild: true`.
- `src/lib/paper-desk.ts:65` `PAPER_BACKFILL_DAYS = 90`.

Measured blast radius:

| Evidence | Value |
| --- | --- |
| Current-version classified rows | 419,279 |
| of which `unresolved` (action null) | 337,909 (80.6 %) |
| of which actually buy/sell | 17,803 (4.2 %) |
| buy/sell rows inside the 90-day window | 10,510 |
| total rows inside the 90-day window | 235,152 |

So a rebuild that can only ever trade ~10.5k rows still pays for 235k rows of
source loading, and it is triggered 80 % of the time by a message that produced
no actionable decision at all.

Rebuild cadence, reconstructed from `PaperRebuildJob."completedAt"` (this
column is written once per *version*, so the deltas below are real wall-clock
completion times, not cumulative counters):

| Local time | completed jobs |
| --- | --- |
| 03:00-04:00 | 80 (the 03:30 backfill wave) |
| 07:00 | 1 |
| 10:00 | 1 |
| 11:00 | 4 |
| 12:00 | 2 |
| 13:00 | 3 |
| 14:00 | 8 |

Inside the 03:30 wave: 47 channels finished between 03:30:04 and 03:40:15.
Per-channel wall time between consecutive completions ranged from ~1 s (tiny
channels) to 60-90 s. On the ~20k-message channels (`cmv9nw5e905232dc2altct968`
年大: 16,019 msg/90d, 19,238 v15 rows) a single rebuild is on the order of a
minute. `PaperRebuildJob.requestVersion` reached 81 for one channel: that
channel has been replayed 81 times.

The drain is scheduled every 2 minutes with `limit=10`
(`/etc/cron.d/msgflow-cron`), and `drainPaperRebuildJobs` claims one job at a
time, so a 10-job backlog is 10 sequential 90-day replays = up to ~10 minutes
of sustained DB + quote-fetch load every wave.

### Finding B (P0): the rebuild's own ledger lookup cannot use any index

`src/lib/paper-trading.ts:1105-1160` (`resolveLedgerDecisions`) does:

```sql
WHERE ruleVersion = $1 AND sourceId IN (...)                    -- pass 1
WHERE ruleVersion = $1 AND sourceTable='MessageHistory'
      AND originalMessageId IN (...)                           -- pass 2
```

Existing indexes on `SignalClassification`:

| index | leading columns |
| --- | --- |
| `..._channel_source_rule_context_key` | `channelId, sourceTable, sourceId, ruleVersion, signalContextVersion` |
| `..._rule_context_outcome_idx` | `ruleVersion, signalContextVersion, outcome` |
| `..._rule_context_action_time_channel_idx` | `ruleVersion, signalContextVersion, action, messageAt, channelId` |

Neither query supplies `channelId` or `signalContextVersion`, so neither can
use a leading column. Measured with `EXPLAIN (ANALYZE, BUFFERS)` on the exact
900-id batch a real replay produces for the busiest channel
(`cmv9mib4q00jt2dc2pnmpccow`, 30,664 live messages):

| query shape | plan | time |
| --- | --- | --- |
| current (`ruleVersion + sourceId IN 900`) | Hash Semi Join -> Seq Scan 419,330 | **2,699 ms** |
| + channelId, sourceTable, signalContextVersion | per-row Index Scan on the unique ledger key | **197 ms** |

The fixed shape is 13.7x faster on the same rows and needs no new index: the
unique key already leads with `channelId, sourceTable, sourceId`. Archive rows
are a second, independent gap: `originalMessageId` is not in any
`SignalClassification` index, so the archive pass is a ~1.93 s parallel seq
scan regardless of batch size (confirmed at 900 and 3,000 ids on
`cmpzmafkk000055lqad6h2i7n`, 21,543 archive rows). The same prefix fix narrows
the archive scan to one channel, which fixes pass 2 as well.

Only the real batch shape is authoritative here. A synthetic EXPLAIN can use the
covering unique index when every id is present, and the planner may reorder a
join so an equality looks useless.

Raw plan, before the fix:

```
Seq Scan on "SignalClassification"  (actual time=0.513..2021.026 rows=419279)
  Filter: (ruleVersion = '2026-12-09.v15')
  Rows Removed by Filter: 306681
  Buffers: shared read=70575
Execution Time: 2077.536 ms
```

And the real runtime statements from the 200 ms slow log within the last hour:

| statement | observed duration |
| --- | --- |
| `SC WHERE ruleVersion AND sourceId IN (...)` | 712 ms (also 1.7-1.8 s) |
| `SC WHERE ruleVersion AND sourceTable AND originalMessageId IN (...)` | 1,962 ms |

One-hour slow-query aggregation (my own diagnostic EXPLAINs and the analysis
`SELECT count(*)` / `pg_column_size` probes excluded):

| bucket | calls | total ms | avg ms |
| --- | --- | --- | --- |
| `SignalClassification` by `sourceId` | 63 | 110,874 | 1,760 |
| `MessageImage` by message batch | 53 | 25,352 | 478 |
| `Message` batch load | 23 | 13,633 | 593 |
| other | 5 | 8,305 | 1,661 |

The `sourceId` bucket alone is **111 s of DB time per hour** out of 158.7 s of
application SQL, and every one of those calls re-scans the same 419k-row table
because it cannot seek. The two 60-minute samples agree (84 s -> 111 s), so
this is the steady state, not a spike.

Root cause in one sentence: the ledger has a *unique* index that is perfectly
capable of answering `(channelId, sourceTable, sourceId, ruleVersion,
signalContextVersion)` in one seek, but the rebuild throws the ids at
`sourceId IN (...)` without the channel and context, so the planner falls back
to a full scan of the whole version.

### Why this compounds

`runPaperDesk` runs `collectTradeLegs` → `defaultLoadMessages` (indexed, 10 ms)
→ `resolveLedgerDecisions` (the two seq scans above) → quote fetch per code
(`fetchOneMinuteBars`, `fetchPrevClose`, memoized per replay) → then a single
large transaction writing Paper* tables with a 300 s timeout
(`PAPER_PERSIST_TRANSACTION_TIMEOUT_MS`). So each job is: ~2-3 s of seq scan +
seconds of quote fetch + a multi-thousand-row transaction. Multiplied by
dozens of triggers per hour.


## Finding B2 (P0, sharpened): the replay reads the same ledger twice, and the second read is redundant

Follow-up call-graph read at 15:45 found what the first pass treated as two
independent slow queries are in fact one query and its duplicate:

1. `defaultLoadMessages()` (paper-trading.ts:863-874) already queries
   `SignalClassification WHERE ruleVersion=... AND action IN ('buy','sell')`
   and keeps `liveContexts` / `historyContexts` for every returned row.
2. It then loads the `Message` / `MessageHistory` bodies for exactly those ids
   (929-1038), so `PaperSourceMessage[]` returned to the caller is already
   ledger-approved.
3. `collectTradeLegs()` (1244) then calls `resolveLedgerDecisions()`, which
   re-queries `SignalClassification` by `sourceId IN (...)` (1095) and by
   `originalMessageId IN (...)` (1124) for the same ids, then looks every row up
   again at 1189-1205.

Measured impact of the duplicate:

| evidence | value |
| --- | --- |
| 24 h slow log, `SignalClassification` | 72 calls / 121.7 s / avg 1,690 ms / max 6,678 ms |
| 24 h slow log, `MessageImage` | 59 calls / 27.0 s / avg 458 ms / max 2,779 ms |
| 24 h slow log, `Message` | 27 calls / 15.5 s / avg 572 ms / max 1,781 ms |
| hour 15:00 app SQL (audit noise included) | 71.0 s |
| hour 14:00 app SQL | 93.1 s |

Two realistic 15:30 statements are exact requests for 900+ message ids. The
first is pass 1 (`ruleVersion = v15 AND sourceId IN (900 ids)`), the second is
pass 2 (`ruleVersion = v15 AND sourceTable='MessageHistory' AND
originalMessageId IN (900 ids)`), two seconds apart on the same connection.
They are issued back to back once per replay, not per page view.

Only one thing in the current data actually needs the second read: the
`SignalOverride` resurrection path. There are 4 trade overrides total (2 buy,
2 sell), and exactly **1 sell** is absent from the `buy/sell` ledger, so it is
the only row that needs a second lookup. Everything else was already in the
first result set.

### Correct fix, in order

1. Return the ledger action with each loaded source row (`PaperSourceMessage`
   already carries `signalContextVersion`), so `collectTradeLegs` does not have
   to re-resolve what `defaultLoadMessages` just read. That removes both
   duplicate statements for every replay.
2. Keep `SignalOverride` resolution, but only for override ids that are absent
   from the buy/sell set (4 rows today), not for the whole 900-id replay batch.
3. If any residual re-read remains, add `channelId + sourceTable +
   signalContextVersion` to it as a guard: on a real 900-id batch that shape used
   the unique ledger key in 197 ms vs 2,699 ms for the current shape.
   Correctness note: a replay batch spans multiple channels, so this has to be
   grouped by `(channelId, signalContextVersion)` first, otherwise an equality
   on one channel would silently drop the other channels' rows.

Either way, the blind "add an index on (ruleVersion, sourceId)" is still the
wrong lever: it measured 487-1,000 ms and 9,656 buffers even with seqscan off.

## Scan counters, 15:30 re-read (unchanged from 15:00)

| table | seq_scan | seq_tup_read | idx_scan | live rows | share of reads by seq |
| --- | --- | --- | --- | --- | --- |
| `SignalClassification` | 1,612 | 479,139,763 | 6,921,583 | 726,209 | 92.3 % |
| `Channel` | 8,243,745 | 523,312,683 | 11,002,685 | 112 | 97.9 % |
| `Subscription` | 36,975 | 15,834,986 | 132,817 | 532 | 94.5 % |
| `Message` | 588 | 82,777,873 | 392,242,754 | 374,166 | 3.4 % |
| `MessageImage` | 100,212 | 18,737,015,599 | 69,621,909 | 257,249 | 27.6 % |

`Subscription` is 532 rows scanned ~30k times each; the absolute cost is low,
but `channel-access.ts` does a `findUnique` per protected request, and
`channel-list-service.ts` does a `findMany` per channel list. It is a cache
candidate, not a P0. `Channel` is the same story at larger volume (112 rows).

## Rebuild trigger evidence (15:35)

- 16-hour total: 99 completed rebuilds, on 99 distinct channels, max 1 run per
  channel. The 03:30 wave is 79 `all-channel-backfill` runs; the other 20 are
  11 `ingest` + 9 `content_changed` classification tasks.
- Ledger security/activity mix (v15): `unresolved` 337,950 (80.6 %), research
  34,172, buy 10,711, sell 7,092, position 6,514, review 5,170, board 4,792,
  experience 4,331, plan 3,309, watch 1,811. Only 17,803 rows (4.2 %) can ever
  produce a fill.
- `resolveLedgerDecisions` has exactly one caller (`collectTradeLegs` at 1253),
  so all 72 slow calls in the slow log belong to the paper replay path, not to
  page rendering.

## Finding C (P1, re-scoped): `MessageImage` latency is batch size, not a missing index

Correction to an earlier draft of this report. The normal 100-id classification
batch (`ocrStatus='success' AND messageId IN (100)`) plans as a Nested Loop on
`MessageImage_messageId_imageKey_key`: **2.18 ms**, 331 buffers. Forcing the
index gives 0.54 ms. The table is not scanning 257k rows on a normal batch.

The slow log's 478 ms average is oversized batches: the same statement with
**900** message ids takes 868 ms, and one `imageKey IN (...)` call at 14:47 took
258 ms. The lever is capping the batch to 100-200 ids, or loading OCR per
logical batch instead of per replayed channel.

The ghost `imageKey img_v3_02ad_e19fca1f-...` still covers ~165k of 257k rows
(all `resource_deleted`, all empty OCR). Killing it upstream in
`message_parser.py extract_text_and_images()` is still worth doing as
data-hygiene P1, but it is not the 478 ms average's cause. Parse change plus a
one-time cleanup both need approval under the repo's data-repair rules.

## Finding C2 (P1): the ledger as a whole is scanned, not sought

`pg_stat_user_tables` for `SignalClassification`:

| metric | value |
| --- | --- |
| seq_scan | 1,603 |
| seq_tup_read | 476,961,728 |
| idx_scan | 6,921,578 |
| live rows | 726,207 (v15 + v13) |
| share of row reads via seq scan | **92.3 %** |

That is **477 million rows read by sequential scan** over the table's lifetime.
For comparison, `Message` reads 3.4 % of its rows via seq scan. This one counter
is the strongest single signal that the ledger's read paths are unindexed, and
it is consistent with the 1.76 s average in the live slow log. Fixing the
`channelId/sourceTable/sourceId/ruleVersion/context` prefix on both passes is
the highest-leverage change in the system.

## Finding D (P1): `Channel` config read 8.2 million times

`pg_stat_user_tables`: `Channel` seq_scan = 8,243,741, live rows = 112. Each
scan is 0.16 ms (negligible per call), but it is called from
`loadEligibleChannelIds` on every page read, every rebuild, every
classification task. A 60 s in-process cache would cut this to noise.

## Finding E (P1): page read is heavier than it looks but not the blocker

`src/lib/signal-ledger-read.ts:275-332` does 4 LEFT JOINs + one correlated
`JSON_AGG` over `MessageImage` per row. Measured 3-day window: 137 ms, correct
index (`SignalClassification_action_messageAt_idx`). 90-day replay-load
`defaultLoadMessages` uses `..._rule_context_action_time_channel_idx` and is
10 ms for a big channel. So the page is acceptable today; it becomes the next
problem only if request volume rises. The page also runs
`SignalOverride.findMany` (kind IN buy/sell) and a second
`getVisibleChannelIds` call per request — cheap now, worth deduplicating.

## Finding F (P1): collector worker burns CPU while fetching nothing

`msgflow_dynamic_worker.py:354-381` spawns a full `msgflowtrading.py` batch
every `fast` interval (5 s). `journalctl` sample:

```
[Worker][fast] Running batch (interval: 5s, tasks: 19)
__BATCH_SUMMARY__ fetched=0 ... wall_ms=1967 lane=fast queued=19
[Worker][fast] Batch finished with exit code 0 in 2173ms
```

19 channel sub-tasks spawn `lark-cli` even when nothing is new. `systemctl
show`: CPUUsageNSec 117,767,549,915,000 = 32.7 CPU-hours over ~3 days uptime,
MemoryCurrent 353 MB (RSS), no restarts. On a 2-vCPU box this is a persistent
~0.45 core of idle polling.

## Finding G (P2): planner memory setting still lies

`effective_cache_size = 4 GB`, `shared_buffers = 128 MB`, host RAM 1941 MB.
The planner is told there is twice the host's RAM available as OS cache, which
biases it toward index scans and random I/O. Suggested 1.5 GB after the ledger
cleanup. **Not changed — needs approval.**

## Finding H (P2): autovacuum lag and dead tuples

| table | live | dead | dead % | last autovacuum |
| --- | --- | --- | --- | --- |
| Message | 374,112 | 33,214 | 8.9 % | 2026-12-08 |
| MessageImage | 257,184 | 31,327 | 12.2 % | 2026-12-08 |
| MessageHistory | 28,902 | 3,000 | 10.4 % | 2026-12-10 |
| SystemSettings | 325 | 91 | 28.0 % | 2026-12-13 |

Global `autovacuum_vacuum_scale_factor = 0.2`; tables that churn constantly
never reach 20 % dead, so they drift for days. Per-table
`autovacuum_vacuum_scale_factor = 0.02` on Message / MessageImage, then one
manual `VACUUM (ANALYZE)`. **Needs approval.**

## What is *not* the bottleneck (measured, then ruled out)

- DB cache: 96.04 % hit, 256M reads vs 6.22B hits. Fine.
- Connections: 11 idle, 1 active. Not pool exhaustion.
- Locks: none blocking.
- Swap/PSI memory: `some avg10 = 0.1 %`; swap used 1.9 GB but no thrash.
- Ledger page query: 137 ms, right index. Fine.
- The 4.4 GB ledger and the pending-OCR index fix from earlier today are still
  holding; do not redo them.

## Recommended order (all require approval; nothing below was executed)

1. **P0 — stop the duplicate ledger read.** Return the action already loaded by
   `defaultLoadMessages` with each source row; keep `SignalOverride` lookup only
   for the 4 override ids. Expected: the 72 slow ledger calls/hour disappear or
   drop to a trickle, and the replay stops paying 2-3 s of seq scan per job.
   Existing EXPLAINs apply only to the residual re-read; the best residual shape
   is the `(channelId, sourceTable, signalContextVersion)` prefix grouped per
   channel (197 ms vs 2,699 ms on the same 900-id batch).
2. **P0 — gate the rebuild on real work.** In `signal-ledger-catchup.ts:554`,
   only enqueue when `decision.action` changes the paper ledger (buy/sell) OR
   the task reason is `content_changed` / a manual override / a context bump.
   Expected: ~80 % of rebuild triggers disappear at the source. Combine with a
   30 s `availableAt` floor so a busy channel replays once, not three times.
3. **P1 — `Channel` / `Subscription` 60 s process cache.** `loadEligibleChannelIds`
   (paper-trading.ts:794) and `channel-access.ts` are read on every page, rebuild
   and classification task; `Channel` is 97.9 % seq, `Subscription` 94.5 % seq.
4. **P1 — cap `Message` / `MessageImage` batch sizes** to ~100-200 ids; the
   900-id batch is what turns a 2 ms query into 868 ms. The normal 100-id batch
   already plans on `MessageImage_messageId_imageKey_key` in 2.18 ms.
5. **P1 — collector idle cost.** Measured 197/200 recent batches with
   `fetched=0`; fast lane spawns every 5 s at 2-11 s wall time (19 tasks). Skip
   `lark-cli` when the lane watermark says nothing is new, or widen the fast
   interval outside 09:15-15:05.
6. **P1 — upstream ghost imageKey fix** in `message_parser.py` + one-time
   cleanup of the 165,288 `resource_deleted` rows (backup → count → sample →
   exact predicate → read-back, per repo rules).
7. **P2 — `effective_cache_size = 1.5 GB`**; per-table autovacuum 0.02 + one
   `VACUUM (ANALYZE)` on Message/MessageImage. Message is 8.9 % dead,
   MessageImage 12.2 %, last autovacuum 2026-12-08.
8. **Housekeeping** — `log_min_duration_statement = 200` was set during this
   audit for measurement. Decide whether to keep it (it produces useful slow
   logs at low volume) or restore the prior value.

## v13 retention (answered)

Production now holds exactly two versions: v15 (419,329 rows / 819 MB, current)
and v13 (306,681 rows / 388 MB, the ready-check fallback). v13 must stay until
the next rule version (v16) has completed for every channel, because the
readiness check falls back to the previous complete version. Deleting v13 now
would remove the only fallback if v15 regresses.

Timing: after the duplicate-read fix and the rebuild gating land, and after v15
has been stable for at least one full ingest cycle (>= 24 h), but before v16 is
rolled out. If P0 slips, v13 can still be kept longer; it costs 388 MB and is
the only readiness fallback

Sequence: back up the v13 rows, count and sample, delete with the exact
predicate `ruleVersion='2026-12-09.v13'`, then verify readiness and a page
read. Expected reclaim: 388 MB heap plus part of the 76 MB unique index. This
is a delete and needs explicit approval before execution.

## Repro (read-only)

```sql
-- rebuild trigger volume
SELECT action, outcome, count(*) FROM "SignalClassification"
WHERE "ruleVersion"='2026-12-09.v15' GROUP BY 1,2 ORDER BY 3 DESC;

-- ledger lookup that cannot use an index
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT id FROM "SignalClassification"
WHERE "ruleVersion"='2026-12-09.v15'
  AND "sourceId" IN (SELECT id FROM "Message" LIMIT 100);

-- rebuild cadence
SELECT date_trunc('hour',"completedAt") h, count(*)
FROM "PaperRebuildJob" WHERE "completedAt" >= now()-interval '14 hours'
GROUP BY 1 ORDER BY 1;
```

## Execution pass: 2026-12-14

Scope: the rebuild/read-amplification items that could be closed without a
schema rewrite. Nothing in this pass has been deployed yet.

### Done (code, validated locally, not deployed)

1. **Rebuild jobs are gated on an actual buy/sell transition.**
   `shouldEnqueuePaperRebuildForLedgerAction(previous, next)` is true only when
   either side is `buy`/`sell` (`signal-ledger-catchup.ts:78`). `upsertDecision`
   now reads the previous action before writing (`:473`), and
   `classifyClaimedTask` uses that value to decide whether to call
   `enqueuePaperRebuild` (`:580`).
   - Why transitions instead of the earlier "skip unresolved" idea: the coarse
     filter would miss `unresolved -> buy` and `plan -> sell`, which do change
     the paper account. The transition predicate catches those while still
     dropping `unresolved -> unresolved` and similar no-op reclassifications.
   - Evidence: 8-case truth table in
     `tests/business/signal-ledger-catchup.test.ts`.
   - Manual overrides are untouched: `setOverrideAndEnqueue` still enqueues a
     rebuild directly, so an operator promotion/demotion cannot be swallowed by
     this gate.

2. **The paper loader no longer resolves the same ledger twice.**
   `PaperSourceMessage.ledgerAction` carries the final rule+override verdict
   (`paper-trading.ts:758`). `defaultLoadMessages` fills it while reading the
   ledger and override rows (`:1035`, `:1090`). `collectTradeLegs` only calls
   the resolver for rows that lack the field, i.e. tests and older injected
   callers (`:1310`). This removes the per-task full-version ledger scan that
   existed after the first query.
   - Overrides of every kind are now read, not just buy/sell, so a manual
     `noise` verdict can veto a rule `buy` and `plan`/`review`/`watch` can
     remove a row from the executable set. Only buy/sell overrides trigger the
     extra source lookup needed to resurrect a row.
   - Evidence: 3 tests in `tests/business/paper-trading.test.ts`: pre-resolved
     `buy` never calls the resolver (resolver throws if reached), pre-resolved
     `null` (noise veto) never calls it and produces no leg, and a mixed batch
     resolves only the row without `ledgerAction`.

3. **Full rebuilds batch derived audit inserts.**
   `PAPER_REBUILD_INSERT_BATCH_SIZE = 500` (`paper-desk.ts:72`). On the full
   rebuild path, rejected-signal rows are deleted then inserted with bounded
   `createMany` batches (`:861`), and `PaperScore` is inserted with one
   `createMany` after its channel-scoped delete (`:1143`). The incremental path
   keeps upserts: it cannot blindly insert because a `(channel, window)` row may
   already exist, and it cannot delete because windows outside the replay must
   survive.
   - This targets the two loops that were still issuing ~18,815 + ~190
     round trips per rebuild. `PaperNav` was already batched by the previous
     pass.

4. **Rebuild stages are observable.**
   `PaperDeskResult.timings` reports `load`, `simulate`, `persist`, `total`
   (`paper-desk.ts:778`), and `runPaperDesk` emits one structured
   `[paper-desk] run` log line with channels, legs, rejections, write mode and
   timings (`:1360`). This is the missing measurement hook from the plan; it
   makes later regressions visible without another manual audit.

5. **Autovacuum tuned for the two append-heavy tables.**
   New migration `20261214010000_autovacuum_message_tables` sets
   `autovacuum_vacuum_scale_factor = 0.02` and
   `autovacuum_analyze_scale_factor = 0.01` for `Message` and `MessageImage`.
   It changes storage parameters only: no rows deleted, no data rewritten, no
   lock beyond the catalog update.
   - Rationale: dead tuples had reached 8-11 % while the global 20 % threshold
     delayed cleanup for days.

### Verification for this pass

- `npx tsc --noEmit`: pass.
- `node --test` business suite: 529 tests, 524 pass, 3 fail. All three failures
  are `subscription-compensation.test.ts`, which creates rows in PostgreSQL and
  cannot reach a local server (`DATABASE_URL` missing, then
  `localhost:5432` unreachable). Every new test in this pass passed.
- `npm run lint`: 0 errors, 53 pre-existing warnings; none in the changed
  files.
- `npm run build`: exit 0. A `PrismaClientInitializationError` is logged while
  statically rendering a channel page because the local database is absent;
  the build still completes.
- `prisma validate`: pass.

### Still pending / deliberately deferred

- **`PaperNav` diff-upsert**: no measured proof yet that the delete+createMany
  pattern is the dominant cost after the new batching; do not change without
  `EXPLAIN`/timing evidence.
- **`SignalClassification.contextJson` vertical partition**: the read path
  already excludes it, but the claimed 20.2 % cache-hit regression needs an
  independent production measurement plus column-width check before a schema
  split.
- **`MessageImage ocrStatus='success'` index**: needs an execution-plan
  comparison on the real success-filter query. The existing partial index only
  covers `pending`.
- **OCR N+1 in `ingest-service.ts`**: group by `imageKey` and update once per
  image instead of per message; not in this pass.
- **Ghost-image feeder cap and fast-lane throttling** (Trading repo), plus
  `runtime-stats` POST throttling: separate batch.
- **Drop `v13` ledger rows**: only after `v16` is complete and verified, per the
  rollback-version rule.
- **Deployment**: not performed. The new autovacuum migration must run through
  the normal `prisma migrate deploy` step, and the running container must be
  verified by image ID after push.
