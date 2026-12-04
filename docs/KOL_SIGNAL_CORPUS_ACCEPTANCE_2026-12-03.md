# KOL Signal Corpus Acceptance (2026-12-03)

Status: accepted for the rule version `2026-12-03.v11`.

## Scope and immutable boundary

The acceptance population is the 95 active, listed, non-research KOL channels. For each channel, the latest completed `SignalClassificationRun` at rule version `2026-12-03.v11` supplies one immutable boundary:

- `snapshotAt`
- `messageMaxId`
- `historyMaxId`
- the run's `signalContextVersion`

Rows created after that snapshot are outside this acceptance. The earlier total of 290,366 mixed post-snapshot rows into the report and is deliberately not used.

## Source accounting

| Check | Result |
| --- | ---: |
| Channels | 95 |
| Source messages | 290,205 |
| Non-empty content | 288,199 |
| Empty content | 2,006 |
| Classification ledger rows | 290,205 |
| Missing ledger rows | 0 |
| History source rows | 0 |

All 95 channel runs completed with no `lastError`, no request/completed mismatch, and no duplicate ledger rows. `historyDone=0` is valid for this boundary: the independent source query found zero `MessageHistory` rows eligible under the fixed watermark. It is not evidence of a skipped history pass.

## Independent CSV audit

The production query exported the fixed-boundary corpus as PostgreSQL CSV. The export is 127,256,745 bytes with SHA-256:

```text
62902d6ca38389799ced546b4d8f07d46d5254a3e0c5231a9ea600b70adebfe0
```

The server export and downloaded copy produced the same hash. `scripts/audit-signal-corpus.cjs` parses the file with a streaming CSV state machine and `StringDecoder`. Line splitting is invalid because 221,138 accepted records contain quoted newlines in their body text.

Independent parse result:

| Check | Result |
| --- | ---: |
| Records | 290,205 |
| Unique source IDs | 290,205 |
| Channels | 95 |
| Embedded-newline records | 221,138 |
| Malformed records | 0 |
| Duplicate source IDs | 0 |
| Missing classifications | 0 |
| Cross-check failures | 0 |

## Classification distribution

| Classification | Count |
| --- | ---: |
| buy | 9,316 |
| sell | 6,007 |
| board | 4,418 |
| experience | 3,670 |
| plan | 2,597 |
| position | 5,185 |
| research | 6,686 |
| review | 4,452 |
| watch | 841 |
| unresolved | 244,714 |
| excluded | 2,319 |

The executable action total is 43,172. The independent audit compares every classification bucket and the source-table distribution against a separate PostgreSQL aggregation; all values match exactly.

The source-table distribution is `Message=290,205` and `MessageHistory=0`. Each channel's CSV row count is also compared against the database's per-channel `sourceRows`; all 95 values match.

## Reproduction

Generate the fixed-boundary channel rows and distribution with the production database, then run:

```bash
node scripts/audit-signal-corpus.cjs \
  --file=signal-corpus-v11.csv \
  --out=signal-corpus-v11-audit.json \
  --expected-records=290205 \
  --expected-channels=95 \
  --expected-nonempty=288199 \
  --expected-empty=2006 \
  --expected-channel-rows=channel-rows.txt \
  --expected-distribution=distribution.txt
```

The command exits non-zero on a malformed or duplicate row, a count mismatch, a missing classification, or any channel/classification/source-table mismatch. Large CSV files and generated acceptance outputs are not committed.

## Residual scope

This item accepts the KOL classification corpus at the fixed v11 boundary. It does not claim that the separate non-KOL universe or every historical manual override has already been converted into classifier rules. Complete manual-override analysis remains tracked as item 30.
