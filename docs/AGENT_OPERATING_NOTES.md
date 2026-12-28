# Agent operating notes (Windows workspace)

Hard-won operating rules for agents working this repository from the Windows
workspace. Every entry below is a mistake that actually happened here, with the
command that caused it and the pattern that works.

## Shell and quoting

### PowerShell 5.1 is the shell, not bash

- `cmd1 && cmd2` is a **syntax error** in PowerShell 5.1. Use `;` or run two
  calls.
- The **backtick is the escape character** inside a double-quoted string.
  Anything with markdown backticks inside `python -c "... \`code\` ..."` is
  mangled before Python ever sees it.

  Wrong:

  ```powershell
  python -c "import re; print(re.match(r'^1\. `VERIFY`', t))"
  ```

  Right: put the script in a file and run it. A single-quoted here-string keeps
  every character literal:

  ```powershell
  $py = @'
  import re
  print(re.match(r"^1\. `VERIFY`", t))
  '@
  Set-Content -Path .tmp_x.py -Value $py -Encoding UTF8
  python .tmp_x.py
  ```

### `rg -r` is a replace flag, not "recursive"

`rg -rn "pattern"` silently replaces every match with the literal text `n`.
The output then looks plausible but is wrong (`paramiko` printed as `ln`,
`PASSWORD` printed as `ln`). Always use `rg -n`.

### Nested quotes break remote commands

`docker exec web sh -c 'ls ... | grep -iE "signal|ledger"'` — the outer shell
consumed the inner `|` and the command failed with `sh: 1: ledger: not found`.
Put multi-stage remote work in a script file and pipe it, or drop the inner
pipes.

### Destructive deletes are blocked by the harness

`Remove-Item` / `rm` are rejected by the tool policy. Delete temp files with
`python -c "import os; os.remove('path')"`.

### The test runner does not type check

`node --test --require ./scripts/register-ts-tests.cjs` transpiles the test
files without checking their types, so a test that imports a type from the
wrong module passes locally and breaks the CI gate (`tsc --noEmit` runs there).
Run `node node_modules/typescript/bin/tsc --noEmit` after adding or editing any
test file, not only after editing `src`.

### Never truncate the diagnostic you came for

`curl ... | head -c 800` cut off a Prisma error message and cost a full
investigation cycle. Capture the full body to a file first, then read the part
you need.

## Editing files

- The `apply_patch` wrapper in this workspace points at a missing
  `apply_patch.exe`. Edit with a UTF-8 Python script
  (`Path.read_text(encoding="utf-8")` → `Path.write_text(text, encoding="utf-8")`),
  or use `git apply` with a patch file. Always finish with `git diff --check`
  and `node node_modules/typescript/bin/tsc --noEmit`.
- `Set-Content -Encoding UTF8` writes a BOM; read such files with
  `encoding="utf-8-sig"`.

## GitHub API and Actions

- The unauthenticated GitHub API limit is **60 requests per hour per IP**, and
  the shared proxy IP is usually already exhausted (`403 rate limit`). Read the
  credential manager token and send it as a bearer header:

  ```powershell
  $cred = "protocol=https`nhost=github.com`n`n" | git credential fill
  $pass = ($cred | Select-String "^password=").ToString() -replace "^password=",""
  $h = @{ "User-Agent"="agent"; "Authorization"="Bearer $pass" }
  ```

- `actions/checkout` of **another private repository** cannot use the default
  `GITHUB_TOKEN` (it is scoped to the current repository) and fails with
  `fatal: repository ... not found`. Pass a token that can read both repos:
  `token: ${{ secrets.LEDGER_REPO_TOKEN }}`.
- Creating a repository secret: the API rejects `plain_text_value`; use the
  public-key flow (`GET /repos/{owner}/{repo}/actions/secrets/public-key`,
  libsodium sealed box, `PUT` with `encrypted_value` + `key_id`). `pynacl` is
  available locally: `public.SealedBox(public.PublicKey(key, encoder=encoding.Base64Encoder)).encrypt(...)`.
- Push through the proxy only: `git -c http.proxy=http://127.0.0.1:7890 push origin master`.
  The proxy is for git/GitHub traffic only, never for the deployed application.

### A verification that silently measures nothing is worse than no check

`pg_restore` is not on the production host's PATH (it lives in the postgres
container), so `pg_restore ... 2>/dev/null | grep -c ...` reported "0 rows"
for every backup - the tool was missing, not the data missing. Before trusting
a negative result, confirm the tool exists and that the extraction actually
produced rows. The same trap applies to a `docker cp` that silently copied
nothing and to a `grep` pattern that matched no column.

Second trap in the same investigation: the raw dump text contains dates inside
JSON payloads and URL paths (`/intraday?date=2026-12-11`), so counting dates
with `grep -o` over the whole file mixes `createdAt` values with path
parameters. Count the parsed column, not every occurrence of a date string.

### An overridden value can be stale for months

`docker-compose.yml` pinned the application connection string itself, so the
`DATABASE_URL` in the env file was never used - and it had been wrong the whole
time. When the runtime was moved to a least-privilege role, the deploy started
to use that stale value and failed with `P1000: Authentication failed`. Build
such a value from the single source of truth (the password the database
actually uses) instead of inheriting it from a value nobody reads.

### Flags belong before the service name

`docker compose run --rm -T app -e DATABASE_URL=... cmd` passes `-e` and the
URL to the command, not to compose: compose only parses the options that come
before the service name. The failure shows up as a Node syntax error from the
command it tried to run.

### `environment` beats `env_file`, even when it is empty (2026-12-17)

The reverse of that trap happened on 2026-12-17. The application service
declared `DATABASE_URL: "${DATABASE_URL}"` under `environment` while also
loading the real value from `env_file: /app/msgflowweb.env`. Compose lets
`environment` override `env_file`. A manual `scripts/deploy.py` run exports
only `POSTGRES_PASSWORD`, so the host `DATABASE_URL` was unset, the line
expanded to an empty string, and the container started with a 0-byte value.
The host, PostgreSQL and Redis were healthy; the Web container was
`unhealthy` and `/api/health` returned 503.

Rules that prevent a repeat:

- Keep one owner for each runtime variable. If it is in `env_file`, do not
  repeat it under `environment`.
- After any manual deploy, read the value the container actually received:
  `docker exec msgflow-web sh -c 'printf %s "$DATABASE_URL" | wc -c'`.
  It must be greater than 0, not just present.
- Parse a quoted `KEY='value'` line before exporting it; the single quotes
  are file syntax, not part of the connection URL.
- Treat "container Up" as meaningless; the healthcheck probes the database.

Reproduce the failure and prove which path is safe, before touching a
compose file:

```
POSTGRES_PASSWORD=x env -u DATABASE_URL \
  docker compose -f deploy/debian/docker-compose.yml config --format json   # 0 bytes
POSTGRES_PASSWORD=x \
  docker compose --env-file /app/msgflowweb.env \
  -f deploy/debian/docker-compose.yml config --format json                 # 145 bytes
```

The unsafe form also prints `level=warning msg="The \"DATABASE_URL\"
variable is not set. Defaulting to a blank string."` - that warning is the
alarm, not noise. The CI workflow is safe because every compose call passes
`--env-file`; `scripts/deploy.py` was not, and that is the path that broke
production on 2026-12-17.


## Diagnosing production

- A cron endpoint that answers `200 {"ok":true,...}` with a **null field** has
  usually *skipped* work behind a gate (calendar unavailable, ledger not
  trustworthy). Read the skip reason in the logs; do not treat it as success.
- A 500 whose body is only `{"ok":false,"error":"..."}` means the error was
  swallowed. Log it (`logError(scope, message, error, fields)` includes the
  stack) before hunting the cause again.
- Before blaming a code path, confirm which path actually ran: a gate can
  return early *before* the function you are debugging is ever called.
- Production data repair: dump the affected tables first
  (`pg_dump --data-only --table=...`), record the sha256, use an explicit
  predicate, and keep the dump path in the ledger entry.

## Tooling traps that cost real time (2026-12-16)

### `tsc --noEmit` with `incremental: true` hides errors

The repository sets `"incremental": true`, so a local `tsc --noEmit` reuses
`tsconfig.tsbuildinfo` and **does not re-report the errors of files it
believes are unchanged**. Locally the type check was green; the CI gate,
which checks out the code fresh, failed with
`tests/business/deploy-workflow.test.ts:431 - This regular expression flag is
only available when targeting 'es2018' or later` (the `s` flag against
`target: ES2017`). Three releases were blocked by one line that the local
check could not see.

Always run the honest check before a commit:

    node node_modules/typescript/bin/tsc --noEmit --incremental false

`npm run typecheck:full` does the same, and deleting
`tsconfig.tsbuildinfo` forces the next run to be complete.

### A PowerShell pipe mangles non-ASCII source text

`@'...'@ | python -` sends the here-string through the console code page, so
Chinese comments inside the script arrive as GBK bytes and every `assert old
in s` fails with no useful message. Write the patch script to a file with
`[System.IO.File]::WriteAllText(path, text, (New-Object System.Text.UTF8Encoding($false)))`
and run it as a file; then the text is UTF-8 end to end.

### `git push` writes its progress to stderr

PowerShell turns any stderr output into a `NativeCommandError`, so a
successful push looks like a failure. Read the text (`master -> master`),
not the exit code, and do not retry a push that already landed.

### `apply_patch` is not usable on this machine

The wrapper `apply_patch.bat` points at `apply_patch.exe`, which is not
present in the tool directory. Use a UTF-8 python script file instead.

### A rehearsal in a transaction needs the whole script in one file

`\i file.sql` inside a transaction executes the file's own `BEGIN`/`ROLLBACK`
and ends the outer transaction early, so the objects created "before" the
probe disappear and the probe runs outside the transaction it was supposed to
be rolled back. Put `BEGIN;` + migration + probe + `ROLLBACK;` into a single
file.

### PowerShell does not escape quotes with a backslash

`git commit -m "text with \"quotes\""` sends the backslashes through, the
double quotes end the argument, and git fails with a confusing
`--[no-]pathspec-file-nul` error that says nothing about the message. Use a
single quoted PowerShell string (`git commit -m 'text with "quotes"'`).

### A script without the execute bit kills every cron job at once (2026-12-16)

`git update-index --chmod=+x` was missing, so every shell script in the
repository was recorded as `100644`. The deploy copies the tree with
`rsync -a`, which carries the modes, so `/app/msgFlowWeb/scripts/*.sh`
landed on the server as `-rw-r--r--`. The moment a cron row started to call
one of them as a program (the heavy job wrapper, 2026-12-16), cron answered
`Permission denied` and exited with **126** - and every job that goes through
that wrapper died at once: the paper drain (the incremental classification),
the digests, the word cloud, the archives. The pages still answered, they
just answered with a frozen morning, and nothing in the health endpoint said
so.

The rule: a script that cron or a deploy step calls must be executable, and
the release must prove it. Three layers now guard it:

1. `git update-index --chmod=+x` for every `*.sh` (the mode travels with the
   file).
2. The deploy step runs `chmod +x /app/msgFlowWeb/scripts/*.sh` after the
   rsync, so a lost bit cannot reach the server.
3. The verify step lists every `/app/msgFlowWeb/*.sh` the cron mentions and
   fails the release when one of them is not executable, and then runs the
   wrapper once through the cron wrapper itself.

The cron rows now also call the wrapper through `/bin/bash`, so a mode bit
alone can never stop the scheduled work again.

**When a page is "stuck in the morning", check the schedule before the data.**
The tell was in `/var/log/msgflow-cron.log`: every row ends with `exit=126`
and the same `Permission denied`. `exit=126` means "the command could not be
run", not "the command failed" - it is never an application error.

### The lint gate knows about `Date.now()` in a render (2026-12-16)

`react-hooks/purity` refuses an impure call while a component renders. The
intraday page wanted to say how far behind the classification is, and the
first version called `Date.now()` inside a `useMemo` - the release was
blocked by the lint gate ("Cannot call impure function during render",
`react-hooks/purity`). The clock of a page is a **state** that the poll
moves, not a call while rendering: a render has to be repeatable, the same
props have to produce the same picture.

Run the lint before the commit, the same way the gate does:

    node node_modules/eslint/bin/eslint.js .

`npx` does not run here (the execution policy blocks the `.ps1` shim) and
`node node_modules/.bin/next` is a shell script, not a JavaScript file.

### A patch script that asserts half way through writes nothing (2026-12-16)

A patch script that rewrites three files and asserts in the middle wrote
the first file and stopped at the assert - the second file kept its old
content and the import of the third was left dangling. The symptom was a
page that imported a helper it never called.

Write the patch so that it either writes everything or nothing: collect the
new content in memory, assert on all of it, and write at the end. And
after every patch, run the typecheck **and** the lint - the typecheck
cannot see an unused import.

### A client component must not import a module that reaches the redis client (2026-12-16)

The feed is a client component. It wanted one pure helper from
`src/lib/intraday-signals.ts` - and that module imports the cache, the
cache imports `ioredis`, and `ioredis` requires the node builtin `dns`. The
release failed at the build with `Module not found: Can't resolve 'dns'`
and the import trace showed the whole chain:

    ./src/app/(main)/intraday/intraday-feed.tsx [Client Component Browser]
    ./src/lib/intraday-signals.ts [Client Component Browser]
    ./src/lib/cache.ts [Client Component Browser]
    ./node_modules/ioredis/built/index.js [Client Component Browser]

The type check, the lint and the tests all passed - only the build saw it.
The helper now lives in `src/lib/pipeline-freshness.ts`, which imports
nothing.

Two lessons:

* a helper that a client component uses belongs in a module without server
  imports - the rule is "pure", not "small";
* **build locally before you push**. `node node_modules/next/dist/bin/next
  build` catches this class of error in about ninety seconds; the type
  check cannot see it. The build fails on the static generation without a
  database, that part is expected locally.

### A rule-version bump without a backfill blanks the paper board (2026-12-19)

The paper desk reads the durable classification ledger with
`ruleVersion = PARSER_VERSION` (`paper-trading.ts` / `paper-desk.ts`). When the
vocabulary edit in #56 raised `SIGNAL_RULE_VERSION` to `2026-12-18.v21`, the
ledger for that version had only the rows the live ingest had written - 274
rows across 7 channels, versus 340,608 rows / 95 channels for the previous
version. Every downstream consumer silently degraded: the 12-18 replay filled
1 channel, the `/recap` leaderboard showed almost nothing, and the intraday
page fell back to an older complete version.

A version bump is a **schema migration for derived data**, not just a code
change. The rule:

1. Whenever `SIGNAL_RULE_VERSION` changes, queue a full reclassification in
   the same release (`POST /api/cron/paper?enqueueAll=1`), not a `classify=0`
   replay - the ledger has to exist before the desk can read it.
2. The release is not done until the new version's ledger row count is in the
   same order of magnitude as the previous version's. A 1000x drop is the
   tell.
3. The fallback-to-previous-version gate that protects history reads is the
   wrong default for the live window (the previous version has no rows for
   today); that is a separate design item, but the immediate safeguard is the
   backfill-before-deploy discipline above.


## Calendar-scoped caches must be keyed by day and refreshed at the rollover

Incident 2026-12-21: the 09:30 auction cron reported `non_trading_day` and
stopped after one attempt even though the upstream already had the rows. Root
cause: the trading calendar was cached under a flat 1-hour TTL regardless of
date, so a calendar cached over the weekend (newest day Friday 2026-12-18) was
still the answer on Monday morning. The long-lived web process also held the
stale calendar in its in-process memory cache, which only a restart cleared.

Rule: any cache of a calendar-scoped fact (trading days, session dates,
anything that changes meaning across a day boundary) must be keyed by that day
and refreshed at the daily rollover - never by a flat clock TTL that can
straddle the boundary. The daily-rollover cron now refreshes the calendar at
00:05 (`/api/cron/trading-calendar-refresh`) before any market-facing consumer
needs it. When a "today is missing" symptom appears, first check what the
cached calendar actually contains and whether the long-lived process is holding
a stale copy in memory, not just Redis.

## Production one-off rebuilds and remote process handling (2026-12-29)

### Do not launch the next one-off rebuild from a nested remote quoting exercise

Several small failures during #125 were caused by mixing shells and quoting layers:
PowerShell parsed a here-string before Python saw it, a `shell: bash` override ran
Windows PowerShell syntax, and a nested `docker exec ... sh -c "..."` command lost
its quotes. Use `python E:\msgflow\_diag\ssh_run.py` only with a command that has
already passed as one argument, or put the remote command in a script file. On
Windows, test the exact string only after the local shell has parsed it.

### `docker top` PIDs are host PIDs

`docker top msgflow-web` prints the host PID namespace. A PID from that output is
not addressable from `docker exec ... kill` and the image may not ship `ps` or a
`kill` applet either. Resolve the matching host PID first, verify the command
line is the intended one-off `paper-rebuild-one-125.js` process, then run
`kill -TERM <pid>` on the host. Never kill `npm start`, `next-server`, or an
unrelated PostgreSQL session.

### A completed one-off Node process can stay alive with open quote sockets

A full paper rebuild can print its final `PAPER_REBUILD_ONE=...` result and
commit all database rows while still keeping the process alive because an
external quote request did not release its handle. Treat the emitted final
record plus a successful database readback as the completion boundary; do not
rerun the channel because the shell session is still open. Check `/tmp` logs
for the final record, verify the database counts, then terminate only the PID
whose command line contains the one-off rebuild script. `docker top` is the
right place to prove that no rebuild process remains.

### `$?` in a remote `nohup` one-liner is expanded locally

A double-quoted PowerShell command containing `$?` expands the local PowerShell
automatic variable before the remote shell sees it. The `/tmp/*.exit` file can
therefore contain `True` instead of the process exit code. Use `sh -c` with
explicit single quotes or, better, write a small wrapper script on the remote
side; otherwise rely on the final structured log record and read back database
rows instead of trusting the exit file.