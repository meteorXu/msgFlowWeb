import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/**
 * 部署流程的回归测试。
 *
 * 这不是样式检查 —— 每一条都对应一个真实踩过的坑：
 *
 *   1. `docker compose run` 会接管 stdin，把通过 `ssh 'bash -s' < 脚本`
 *      送过去的脚本剩下部分当输入吃掉，bash 读到 EOF，脚本提前结束。
 *      `up -d` 从没执行，容器还是旧的，而部署报告成功。连踩三次。
 *   2. 服务器端的 `docker compose build app` 忘了删，线上构建和 CI 构建
 *      同时跑，线上那个把 1.9GB 内存的机器压到冻结。
 *   3. 验收在容器 healthy 之前就检查，会把成功的部署判成失败。
 *   4. StrictHostKeyChecking=no 让 SSH 通道不验证主机。
 *
 * 直接对文本断言，不引 YAML 解析库 —— 免得为了一个测试给 lock 文件加依赖。
 */

const workflowPath = path.join(process.cwd(), ".github", "workflows", "deploy.yml");
const workflow = readFileSync(workflowPath, "utf8");

/** 取某个 step 的 run 块（缩进 10 空格的 "run: |" 之后，到下一个同级 step 之前）。 */
function stepScript(name: string): string {
  const marker = `- name: ${name}`;
  const start = workflow.indexOf(marker);
  assert.ok(start >= 0, `找不到步骤: ${name}`);
  const runAt = workflow.indexOf("run: |", start);
  assert.ok(runAt >= 0, `步骤 ${name} 没有 run 块`);
  const lines = workflow.slice(runAt).split("\n");
  const body: string[] = [];
  let indent = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") {
      body.push(line);
      continue;
    }
    const lineIndent = line.length - line.trimStart().length;
    if (i === 1) {
      indent = lineIndent;
      continue;
    }
    if (lineIndent <= indent && line.trim().startsWith("- ")) break;
    body.push(line);
  }
  return body.join("\n");
}

const deployScript = stepScript("Deploy Web from staged checkout");
const verifyScript = stepScript("Verify Web");
const allScripts = workflow
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");
const ciMigrateAt = workflow.indexOf("run: npx prisma migrate deploy");
const ciVerifyAt = workflow.indexOf("run: node prisma/verify-schema.mjs");
const productionMigrateAt = workflow.indexOf(
  "./node_modules/.bin/prisma migrate deploy < /dev/null",
);
const productionVerifyAt = workflow.indexOf(
  "run --rm --no-deps -T app node prisma/verify-schema.mjs < /dev/null",
);
// The deploy reads the migration status once before the migration (to decide
// whether a database dump is needed) and once after the schema verification
// (to prove the database is up to date). The last one is the one that has to
// follow the verification.
const productionStatusAt = workflow.lastIndexOf(
  "run --rm --no-deps -T app ./node_modules/.bin/prisma migrate status < /dev/null",
);

test("the deploy script exists", () => {
  assert.ok(deployScript.length > 0, "找不到部署脚本");
});

test("every compose command reads stdin from /dev/null", () => {
  // compose 会接管 stdin；不显式断开，它会吃掉脚本的后半段。
  const composeLines = deployScript
    .split("\n")
    .filter((line) => line.includes("${COMPOSE[@]}") && !line.trimStart().startsWith("#"));

  assert.ok(composeLines.length > 0, "没有找到 compose 调用");
  for (const line of composeLines) {
    assert.ok(
      line.includes("< /dev/null"),
      `compose 命令没有断开 stdin，会吃掉脚本后续内容: ${line.trim()}`,
    );
  }
});

test("the image is never built on the production host", () => {
  // 这台机器只有 1.9GB 内存 / 2 核，在线上 next build 会把全站拖死。
  assert.ok(
    !/\$\{COMPOSE\[@\]\}[^\n]*\bbuild app\b/.test(deployScript),
    "部署脚本里还有服务器端构建",
  );
  assert.ok(
    deployScript.includes("docker image inspect msgflowweb:latest"),
    "缺少镜像存在性检查",
  );
});

test("the container is force-recreated", () => {
  // compose 不会因为镜像 tag 指向了新的 image ID 就重建容器。
  assert.ok(
    deployScript.includes("--force-recreate"),
    "缺少 --force-recreate，容器会继续跑旧镜像",
  );
});

test("the deploy waits for the container to be healthy", () => {
  assert.ok(
    /healthy\*/.test(deployScript),
    "部署没有等容器 healthy —— healthcheck 的 start_period 是 30 秒",
  );
});

test("the verify step compares the running image with the shipped one", () => {
  assert.ok(
    verifyScript.includes("running_image") && verifyScript.includes("loaded_image"),
    "验收没有核对运行中的镜像是不是刚传上来的那个",
  );
});

test("the host key is always verified", () => {
  assert.ok(
    !allScripts.includes("StrictHostKeyChecking=no"),
    "有地方还在用 StrictHostKeyChecking=no",
  );
  assert.ok(
    allScripts.includes("StrictHostKeyChecking=yes"),
    "没有开启主机密钥校验",
  );
});

test("the password never reaches the process argument list", () => {
  // sshpass -p 会把密码暴露在 argv 里，任何同机器的进程都能读到。
  assert.ok(!allScripts.includes("sshpass -p"), "还有 sshpass -p 的用法");
});

test("the schema verifier guards cursor and channel-context identifiers", () => {
  const verifierPath = path.join(process.cwd(), "prisma", "verify-schema.mjs");
  assert.ok(existsSync(verifierPath), "prisma/verify-schema.mjs is missing");
  const verifier = readFileSync(verifierPath, "utf8");

  assert.ok(verifier.includes('"initialMessageCursor"'), "missing initialMessageCursor assertion");
  assert.ok(verifier.includes('"initialHistoryCursor"'), "missing initialHistoryCursor assertion");
  for (const column of [
    "signalContextVersion",
    "descriptionSource",
    "descriptionRuleVersion",
    "descriptionSignalContextVersion",
    "descriptionGeneratedAt",
    "descriptionGenerationError",
  ]) {
    assert.ok(
      verifier.includes(`"${column}"`),
      `missing channel column assertion: ${column}`,
    );
  }
  assert.ok(
    verifier.includes("ChannelProfileEvidence: ["),
    "missing channel profile evidence table assertion",
  );
  assert.ok(
    verifier.includes('"ChannelProfileEvidence_source_context_key"'),
    "missing channel profile evidence unique index assertion",
  );
  assert.ok(
    verifier.includes('"ChannelProfileEvidence_channel_context_time_idx"'),
    "missing channel profile evidence time index assertion",
  );
  assert.ok(
    verifier.includes('"SignalClassification_channel_source_rule_context_key"'),
    "missing channel-scoped classification index assertion",
  );
  assert.ok(
    verifier.includes('"PaperSignal_channel_source_parser_context_key"'),
    "missing channel-scoped paper-signal index assertion",
  );
  assert.ok(
    verifier.includes("PaperRebuildJob_channelId_key"),
    "missing paper rebuild channel uniqueness assertion",
  );
  assert.ok(
    verifier.includes("PaperRebuildJob_status_availableAt_idx"),
    "missing paper rebuild queue index assertion",
  );
  assert.ok(
    verifier.includes("PaperRebuildJob_channelId_status_idx"),
    "missing paper rebuild channel/status index assertion",
  );
  assert.ok(
    verifier.includes("PaperRebuildJob: ["),
    "missing paper rebuild column assertions",
  );
  assert.ok(
    verifier.includes('"SignalOverride_messageId_fkey"'),
    "missing archived-override foreign-key assertion",
  );
  assert.ok(verifier.includes("information_schema.columns"), "verifier does not inspect real columns");
});

test("both CI and production verify migrated PostgreSQL identifiers", () => {
  assert.ok(ciMigrateAt >= 0, "CI does not replay migrations");
  assert.ok(ciVerifyAt > ciMigrateAt, "CI must verify identifiers after migration replay");
  assert.ok(productionMigrateAt >= 0, "production deployment does not apply migrations");
  assert.ok(
    productionVerifyAt > productionMigrateAt,
    "production must verify identifiers after applying migrations",
  );
  assert.ok(
    productionStatusAt > productionVerifyAt,
    "verification must run before migrate status and deployment",
  );
});

test("the cursor repair migration quotes identifiers without dropping values", () => {
  const migrationPath = path.join(
    process.cwd(),
    "prisma",
    "migrations",
    "20261130010000_signal_classification_initial_cursor_case_fix",
    "migration.sql",
  );
  assert.ok(existsSync(migrationPath), "cursor identifier repair migration is missing");
  const migration = readFileSync(migrationPath, "utf8");

  assert.ok(
    migration.includes('RENAME COLUMN initialmessagecursor TO "initialMessageCursor"'),
    "repair migration does not rename the lowercase message cursor in place",
  );
  assert.ok(
    migration.includes('RENAME COLUMN initialhistorycursor TO "initialHistoryCursor"'),
    "repair migration does not rename the lowercase history cursor in place",
  );
  assert.ok(
    migration.includes('ADD COLUMN IF NOT EXISTS "initialMessageCursor" TEXT'),
    "fallback message cursor column is not quoted",
  );
  assert.ok(
    migration.includes('ADD COLUMN IF NOT EXISTS "initialHistoryCursor" TEXT'),
    "fallback history cursor column is not quoted",
  );
  assert.ok(!/\bDROP\s+(COLUMN|TABLE)\b/i.test(migration), "repair migration must preserve values");
});

test("the paper rebuild migration preserves quoted identifiers and queue indexes", () => {
  const migrationPath = path.join(
    process.cwd(),
    "prisma",
    "migrations",
    "20261202000000_paper_rebuild_jobs",
    "migration.sql",
  );
  assert.ok(existsSync(migrationPath), "paper rebuild queue migration is missing");
  const migration = readFileSync(migrationPath, "utf8");

  assert.ok(
    migration.includes('CREATE TABLE IF NOT EXISTS "PaperRebuildJob"'),
    "queue table name is not quoted",
  );
  assert.ok(
    migration.includes('"requestVersion" INTEGER NOT NULL DEFAULT 1'),
    "queue migration lost requestVersion",
  );
  assert.ok(
    migration.includes('CREATE UNIQUE INDEX IF NOT EXISTS "PaperRebuildJob_channelId_key"'),
    "queue migration lost one-row-per-channel identity",
  );
  assert.ok(
    migration.includes('CREATE INDEX IF NOT EXISTS "PaperRebuildJob_status_availableAt_idx"'),
    "queue migration lost the claim index",
  );
  assert.ok(
    migration.includes('CREATE INDEX IF NOT EXISTS "PaperRebuildJob_channelId_status_idx"'),
    "queue migration lost the channel/status index",
  );
});

test("production installs and verifies the authenticated paper rebuild cron", () => {
  assert.ok(deployScript.includes("test -f \"$STAGE/deploy/debian/msgflow-cron\""),
    "deployment does not require the cron artifact");
  assert.ok(deployScript.includes("install -m 644 -o root -g root \"$CRON_SRC\" /etc/cron.d/msgflow-cron.new"),
    "cron is not installed atomically through a temporary file");
  assert.ok(deployScript.includes("mv -f /etc/cron.d/msgflow-cron.new /etc/cron.d/msgflow-cron"),
    "cron temporary file is not atomically promoted");
  assert.ok(deployScript.includes("systemctl reload cron || systemctl restart cron"),
    "cron is not reloaded after installation");
  assert.ok(deployScript.includes("grep -Eq '^CRON_TZ=Asia/Shanghai$' \"$CRON_SRC\""),
    "cron timezone is not validated before installation");
  assert.ok(deployScript.includes("api/cron/paper?drain=1&limit=10&classifyLimit=200"),
    "paper rebuild drain cron row is missing");
  const cronPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron");
  const cron = readFileSync(cronPath, "utf8");
  const drainLines = cron.split("\n").filter((line) =>
    /api\/cron\/paper\?drain=1/.test(line) && !line.trimStart().startsWith("#"),
  );
  assert.equal(drainLines.length, 1, "paper drain must have exactly one scheduler row");
  // The drain is one of the heavy jobs: it takes the heavy lock exclusively
  // and skips its round when another heavy job holds it. The lock itself has
  // to be non-blocking, otherwise the cron ticks would pile up.
  assert.ok(drainLines[0]?.includes("heavy-job-run.sh --exclusive"),
    "paper drain must take the heavy job lock exclusively");
  const heavyRunner = readFileSync(path.join(process.cwd(), "scripts", "heavy-job-run.sh"), "utf8");
  assert.match(heavyRunner, /FLOCK_ARGS=\(-x -n\)/,
    "the exclusive heavy lock must not block the cron ticks");

  const digestLines = cron.split("\n").filter((line) =>
    /api\/cron\/channel-digest/.test(line) && !line.trimStart().startsWith("#"),
  );
  assert.ok(digestLines.length > 0, "the digest cron rows are missing");
  assert.ok(digestLines.every((line) => line.includes("heavy-job-run.sh --shared")),
    "the digests must take the heavy lock in shared mode so they can run together");

  assert.ok(verifyScript.includes("stat -c '%a %U %G' /etc/cron.d/msgflow-cron"),
    "production cron permissions are not verified");
  assert.ok(verifyScript.includes("api/cron/paper?drain=1&limit=1&classifyLimit=1"),
    "deployment does not exercise the authenticated paper drain");
  assert.ok(verifyScript.includes("\"Authorization: Bearer ${CRON_SECRET}\""),
    "paper drain verification does not present the cron secret");
});

test("the collector's workflow also verifies the host key", () => {
  // trading 侧同理。CI 只检出本仓库，检不到就跳过。
  const tradingWorkflowPath = path.join(
    process.cwd(),
    "..",
    "msgflowtrading",
    ".github",
    "workflows",
    "deploy.yml",
  );
  if (!existsSync(tradingWorkflowPath)) return;
  const tradingWorkflow = readFileSync(tradingWorkflowPath, "utf8");
  assert.ok(
    !tradingWorkflow.includes("StrictHostKeyChecking=no"),
    "trading 的 workflow 里还有 StrictHostKeyChecking=no",
  );
});

test("the intraday digest cron matches the confirmed Beijing-time schedule", () => {
  const cronPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron");
  const cron = readFileSync(cronPath, "utf8");
  const lines = cron.split("\n").filter((line) =>
    /channel-digest\?kind=intraday/.test(line) && !line.trimStart().startsWith("#"),
  );
  assert.equal(lines.length, 2, "intraday digest should be split into the two explicit cron rows");
  assert.ok(lines.some((line) => line.startsWith("0 10,11 ")), "missing 10:00/11:00 row");
  assert.ok(lines.some((line) => line.startsWith("30 9,10,11,13,14 ")), "missing 09:30/10:30/11:30/13:30/14:30 row");
  assert.ok(lines.every((line) => !line.includes("12:30") && !/ 12[, -]/.test(line)), "12:30 must not run");
  assert.ok(!cron.includes("0,30 9-11 * * 1-5 root"), "broad stepped intraday schedule must not return");
});

test("the word cloud recomputes hourly instead of every five minutes", () => {
  const cronPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron");
  const cron = readFileSync(cronPath, "utf8");
  const lines = cron.split("\n").filter((line) =>
    /api\/cron\/wordcloud/.test(line) && !line.trimStart().startsWith("#"),
  );

  assert.equal(lines.length, 1, "word cloud must have exactly one scheduler row");
  assert.ok(lines[0]?.startsWith("0 * * * * "), "word cloud must run once per hour");
  assert.ok(!lines[0]?.startsWith("*/5 "), "word cloud must not run every five minutes");
});

test("the deploy captures the business invariants before it migrates", () => {
  // The 2026-12-13 cascade deleted the user table and its children while the
  // pipeline reported success, because the verification only asked the
  // database whether it was alive.
  const captureAt = deployScript.indexOf("capture-invariants.mjs");
  const migrateAt = deployScript.indexOf("prisma migrate deploy");
  assert.ok(captureAt > 0, "the deploy does not capture the business invariants");
  assert.ok(migrateAt > 0, "the migration step is missing");
  assert.ok(
    captureAt < migrateAt,
    "the invariants have to be captured before the migration runs",
  );
  assert.ok(
    deployScript.includes('> "$BAK/invariants-before.json"'),
    "the captured invariants are not stored with the source backup",
  );
});

test("the verification refuses a release that lost rows", () => {
  assert.ok(
    verifyScript.includes("check-invariants.mjs"),
    "the verification does not compare the business invariants",
  );
  assert.ok(
    verifyScript.includes("/app/backups/invariants-latest.json"),
    "the verification does not read the captured invariants",
  );
});

test("every cron row runs through the timestamped wrapper", () => {
  const cronPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron");
  const cron = readFileSync(cronPath, "utf8");
  const rows = cron
    .split("\n")
    .filter((line) => line.trim() && !line.trimStart().startsWith("#") && /\sroot\s/.test(line));
  assert.ok(rows.length > 5, `expected the cron rows, found ${rows.length}`);
  for (const row of rows) {
    if (row.includes("msgflow-disk-maintenance") || row.includes("docker builder prune")) continue;
    assert.ok(
      row.includes("/usr/local/sbin/msgflow-cron-run"),
      `cron row without the timestamped wrapper: ${row.trim()}`,
    );
  }
  const wrapperPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron-run");
  assert.ok(existsSync(wrapperPath), "the cron wrapper is missing");
  const wrapper = readFileSync(wrapperPath, "utf8");
  assert.ok(wrapper.includes("exit=$rc"), "the wrapper does not record the exit status");
  assert.ok(
    deployScript.includes("install -m 755 -o root -g root /app/msgFlowWeb/deploy/debian/msgflow-cron-run"),
    "the deploy does not install the cron wrapper",
  );
  assert.ok(
    verifyScript.includes("test -x /usr/local/sbin/msgflow-cron-run"),
    "the verification does not check the cron wrapper",
  );
});

test("the scripts the cron runs must be executable, and the release must prove it", () => {
  // 2026-12-16: the cron started to call the heavy job wrapper as a program
  // while git recorded it as 100644. rsync -a carried the mode to the server,
  // the kernel refused to run the file, and every heavy job died with exit
  // 126: the paper drain (the incremental classification), the digests, the
  // word cloud and the archives. The pages still answered - with a morning
  // that never moved again.
  assert.ok(
    deployScript.includes("chmod +x /app/msgFlowWeb/scripts/*.sh"),
    "the deploy must give the shell scripts their execute bit back",
  );
  assert.ok(
    verifyScript.includes("the cron cannot run"),
    "the verification must fail when a script the cron calls cannot be run",
  );
  assert.ok(
    verifyScript.includes("heavy-job-run.sh --exclusive"),
    "the verification must run the heavy job wrapper once",
  );

  // The mode bit alone must never be able to stop the scheduled work.
  const cronPath = path.join(process.cwd(), "deploy", "debian", "msgflow-cron");
  const cron = readFileSync(cronPath, "utf8");
  const wrapperRows = cron
    .split("\n")
    .filter((line) => line.includes("heavy-job-run.sh") && !line.trimStart().startsWith("#"));
  assert.ok(wrapperRows.length > 0, "no cron row uses the heavy job wrapper");
  for (const row of wrapperRows) {
    assert.ok(
      row.includes("/bin/bash /app/msgFlowWeb/scripts/heavy-job-run.sh"),
      `the cron row must call the wrapper through bash: ${row.trim()}`,
    );
  }
});

test("a migration is only applied after a database dump with room for it", () => {
  // A compressed dump of this database measures 402 MB and the volume has
  // under 14 GB free, so a dump per deploy would fill the disk. The dump is
  // taken when a migration is pending, the deploy refuses to migrate without
  // room, and only the last two dumps are kept.
  const scriptPath = path.join(process.cwd(), "scripts", "take-migration-dump.sh");
  assert.ok(existsSync(scriptPath), "the migration dump script is missing");
  const script = readFileSync(scriptPath, "utf8");
  assert.ok(
    deployScript.includes("scripts/take-migration-dump.sh"),
    "the deploy does not take a database dump before it migrates",
  );
  assert.ok(
    script.includes("have not yet been applied"),
    "the dump is not tied to a pending migration",
  );
  assert.ok(script.includes("pg_dump"), "the script does not dump the database");
  assert.ok(
    /FREE_MB[\s\S]*-lt[\s\S]*MIN_FREE_MB/.test(script),
    "the script does not check that the disk has room for the dump",
  );
  assert.ok(script.includes("sha256sum"), "the script does not record the checksum");
  assert.ok(script.includes("db-migration-"), "the dump has no name of its own");
  assert.ok(script.includes('KEEP:-2'), "the dumps are not pruned to two");
  const migrateAt = deployScript.indexOf("prisma migrate deploy");
  const dumpAt = deployScript.indexOf("scripts/take-migration-dump.sh");
  assert.ok(migrateAt > 0, "the migration step is missing");
  assert.ok(
    dumpAt > 0 && dumpAt < migrateAt,
    "the dump must be taken before the migration runs",
  );
});

test("the migrations run with the owner connection, not the runtime role", () => {
  // The application runtime must not be a PostgreSQL superuser, so the deploy
  // needs a separate connection for the schema changes.
  assert.ok(
    deployScript.includes("MIGRATION_DATABASE_URL"),
    "the deploy does not use a separate migration connection",
  );
  const migrateAt = deployScript.indexOf("prisma migrate deploy");
  assert.ok(migrateAt > 0, "the migration step is missing");
  const window = deployScript.slice(Math.max(0, migrateAt - 400), migrateAt);
  assert.ok(
    window.includes('-e DATABASE_URL="$MIGRATION_DATABASE_URL"'),
    "the migration still runs with the runtime connection",
  );
});

test("the migrations run with a connection that is actually defined", () => {
  // The migration step used the owner connection, but the line that built it
  // was removed while the step kept using it: prisma then started with an
  // empty DATABASE_URL and every deploy died with a validation error that
  // said nothing about the missing variable.
  const assignAt = deployScript.indexOf("MIGRATION_DATABASE_URL=");
  const useAt = deployScript.indexOf('-e DATABASE_URL="$MIGRATION_DATABASE_URL"');
  assert.ok(assignAt >= 0, "the migration connection is never built");
  assert.ok(useAt >= 0, "the migration step does not use the owner connection");
  assert.ok(assignAt < useAt, "the migration connection is used before it is built");
  assert.match(deployScript, /OWNER_PASSWORD=/);
  assert.match(deployScript, /test -n "\$OWNER_PASSWORD"/);
});
test("production installs bounded journald and logrotate artifacts before cleanup", () => {
  const journald = readFileSync(
    path.join(process.cwd(), "deploy", "debian", "journald-msgflow.conf"),
    "utf8",
  );
  assert.match(journald, /SystemMaxUse=150M/, "journald retention cap is missing");
  assert.match(journald, /SystemMaxFileSize=50M/, "journald file-size cap is missing");
  assert.match(journald, /SystemKeepFree=1G/, "journald free-space floor is missing");

  const logrotate = readFileSync(
    path.join(process.cwd(), "deploy", "debian", "logrotate-msgflow.conf"),
    "utf8",
  );
  assert.match(logrotate, /\/var\/log\/msgflow\*\.log/);
  assert.match(logrotate, /maxsize 50M/);
  assert.match(logrotate, /rotate 4/);
  assert.match(logrotate, /copytruncate/);

  assert.ok(
    deployScript.includes("install -d -m 755 -o root -g root /etc/systemd/journald.conf.d"),
    "journald drop-in directory is not created before install",
  );
  assert.ok(
    deployScript.includes(
      "install -m 644 -o root -g root /app/msgFlowWeb/deploy/debian/journald-msgflow.conf /etc/systemd/journald.conf.d/10-msgflow-cap.conf.new",
    ),
    "journald drop-in is not installed through a temporary file",
  );
  assert.ok(
    deployScript.includes(
      "mv -f /etc/systemd/journald.conf.d/10-msgflow-cap.conf.new /etc/systemd/journald.conf.d/10-msgflow-cap.conf",
    ),
    "journald drop-in is not atomically promoted",
  );
  assert.ok(
    deployScript.includes("systemctl kill --signal=SIGUSR2 systemd-journald.service"),
    "journald is not asked to apply the cap",
  );
  assert.ok(
    deployScript.includes(
      "install -m 644 -o root -g root /app/msgFlowWeb/deploy/debian/logrotate-msgflow.conf /etc/logrotate.d/msgflow-syslog.new",
    ),
    "logrotate policy is not installed through a temporary file",
  );
  assert.ok(
    deployScript.includes(
      "mv -f /etc/logrotate.d/msgflow-syslog.new /etc/logrotate.d/msgflow-syslog",
    ),
    "logrotate policy is not atomically promoted",
  );
  assert.ok(
    deployScript.includes("logrotate -f /etc/logrotate.d/msgflow-syslog || true"),
    "logrotate is not applied during deployment",
  );
  assert.ok(
    verifyScript.includes("systemd-analyze cat-config systemd/journald.conf"),
    "verify does not read the effective journald configuration",
  );
  assert.match(
    verifyScript,
    /SystemMaxUse=150M[\s\S]*SystemMaxFileSize=50M/,
    "verify does not enforce the effective journald cap",
  );
  assert.ok(
    verifyScript.includes("logrotate -d /etc/logrotate.d/msgflow-syslog"),
    "verify does not validate the installed logrotate policy",
  );
});

test("disk maintenance protects backups and removes only explicit legacy garbage", () => {
  const maintenance = readFileSync(
    path.join(process.cwd(), "deploy", "debian", "disk-maintenance.sh"),
    "utf8",
  );
  const normalize = maintenance.replace(/\r\n/g, "\n");
  assert.ok(
    normalize.includes('/var/log/msgflow_webhook.log'),
    "memory/disk cleanup points at the wrong webhook log name",
  );
  assert.ok(
    maintenance.includes("--dry-run"),
    "maintenance script lost its dry-run mode",
  );
  assert.ok(
    normalize.includes("AUDIT_BACKUP_DIR=\"${AUDIT_BACKUP_DIR:-/opt/msgflow/backups}\""),
    "legacy backup root is not documented/overridable",
  );
  for (const dump of [
    "msgflow-2026-12-13-0330.dump",
    "msgflow-2026-12-21-0330.dump",
    "msgflow-2026-12-22-0330.dump",
    "msgflow-2026-12-23-0330.dump",
  ]) {
    assert.ok(normalize.includes(dump), `maintenance script may prune protected dump ${dump}`);
  }
  assert.ok(
    normalize.includes("PROTECTED_SIGNAL_DUMPS") &&
      normalize.includes('AUDIT_BACKUP_DIR'),
    "maintenance script must keep the audit backup directory out of old /opt cleanup",
  );
  assert.ok(
    normalize.includes('find "$AUDIT_BACKUP_DIR" -mindepth 1 -maxdepth 1'),
    "maintenance script must clean legacy /opt backups without deleting the backups directory",
  );
  assert.ok(
    normalize.includes("KEEP_STAGING=\"${KEEP_STAGING:-1}\""),
    "maintenance script retains more than one web staging snapshot",
  );
  assert.ok(
    normalize.includes("TRADING_LOGS_KEEP_DAYS"),
    "maintenance script lost Trading log retention",
  );
});

test("the production worker installs and verifies a bounded memory drop-in", () => {
  const root = path.join(process.cwd(), "..", "msgflowtrading");
  const fixtureRoot = path.join(process.cwd(), "tests", "fixtures", "trading-release-guard");
  const base = existsSync(path.join(root, "deploy", "trading-deploy.sh")) ? root : fixtureRoot;
  const dropIn = readFileSync(
    path.join(base, "deploy", "systemd", "msgflow-dynamic-worker.service.d", "10-memory.conf"),
    "utf8",
  );
  assert.match(dropIn, /^\[Service\]$/m);
  assert.match(dropIn, /^MemoryHigh=1024M$/m);
  assert.match(dropIn, /^MemoryMax=1280M$/m);

  const deploySh = readFileSync(path.join(base, "deploy", "trading-deploy.sh"), "utf8");
  assert.ok(
    deploySh.includes("10-memory.conf") &&
      deploySh.includes("/etc/systemd/system/${SERVICE}.d/10-memory.conf.new"),
    "trading-deploy.sh does not install the memory drop-in atomically",
  );
  assert.ok(
    deploySh.includes("MemoryMax"),
    "trading-deploy.sh does not validate the effective MemoryMax",
  );
  assert.match(
    deploySh,
    /MemoryMax[\s\S]*infinity[\s\S]*die/,
    "trading-deploy.sh accepts an unbounded memory limit",
  );

  const tradingWorkflow = readFileSync(
    path.join(base, ".github", "workflows", "deploy.yml"),
    "utf8",
  );
  assert.match(
    tradingWorkflow,
    /systemctl show msgflow-dynamic-worker\.service -p MemoryMax --value/,
    "Trading verify does not read MemoryMax",
  );
  assert.match(
    tradingWorkflow,
    /systemctl show msgflow-dynamic-worker\.service -p MemoryHigh --value/,
    "Trading verify does not read MemoryHigh",
  );
  assert.match(
    tradingWorkflow,
    /MemoryMax=1\.2G|MemoryMax=1280M|MemoryMax=1342177280/,
    "Trading verify has no expected MemoryMax assertion",
  );
});

test("manual deployers cannot run anymore", () => {
  // 2026-12-17 (PROJECT_TODO item 47): a hand-run `docker compose up` built
  // the image on the 1.9 GB host and started the container with a blank
  // DATABASE_URL. The site went 503 for ten minutes. Both hand-run deployers
  // are refused stubs now; this test keeps them refused.
  const manualEntryPaths = ["scripts/deploy.py", "deploy.py"];
  for (const rel of manualEntryPaths) {
    const script = readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(
      script.includes("Manual deployment is disabled"),
      `${rel} no longer refuses manual deployment`,
    );
    // The stub documents what it used to do, so the guard must look at code,
    // not at the prose docstring.
    const code = script.replace(/"""[\s\S]*?"""/g, "");
    assert.ok(
      !/paramiko|subprocess|docker compose/.test(code),
      `${rel} still reaches SSH or compose`,
    );
    assert.match(script, /SystemExit\(2\)|exit\(2\)/, `${rel} must exit 2`);
  }

  // setup-cicd.sh used to install a webhook that deployed on every push,
  // bypassing the gate and building Next.js on the production host.
  const setup = readFileSync(path.join(process.cwd(), "setup-cicd.sh"), "utf8");
  assert.ok(
    setup.includes("setup-cicd.sh is retired"),
    "setup-cicd.sh no longer refuses to install the webhook deploy path",
  );
  assert.ok(
    !/docker compose build app/.test(setup),
    "setup-cicd.sh still builds on the production host",
  );
});

test("the docs no longer teach a manual deploy command", () => {
  // Docs drift is how the next agent rediscovers the broken path.
  const docs = [
    "README.md",
    "AGENTS.md",
    "docs/DEBIAN_DEPLOY.md",
    "docs/github-actions-setup.md",
    "docs/ARCHITECTURE_MEMORY.md",
  ];
  for (const rel of docs) {
    const doc = readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(
      !doc.includes("python deploy.py"),
      `${rel} still tells someone to run python deploy.py`,
    );
    assert.ok(
      !doc.includes("python scripts/deploy.py"),
      `${rel} still tells someone to run python scripts/deploy.py`,
    );
  }
});

test("the trading webhook cannot deploy by request anymore", () => {
  // The webhook on the trading host used to expose POST /deploy/manual, which
  // ran trading-deploy.sh for anyone holding the token. GitHub Actions owns
  // that release path too, so the route must answer 410 and the deploy
  // helper must refuse to run.
  //
  // CI checks out only this repository, so the sibling checkout is absent
  // there. When it is present (the local two-repo workspace) the test reads
  // the real files; in CI the committed copy in tests/fixtures/
  // trading-release-guard/ is read instead. That copy is what the Web gate
  // can prove: the guard must stay a guard, and a fixture that drifts from
  // the sibling checkout is itself a failure once the local checkout exists.
  const root = path.join(process.cwd(), "..", "msgflowtrading");
  const fixtureRoot = path.join(process.cwd(), "tests", "fixtures", "trading-release-guard");
  const sibling = existsSync(path.join(root, "webhook_server.py"));
  const base = sibling ? root : fixtureRoot;
  const webhook = readFileSync(path.join(base, "webhook_server.py"), "utf8");
  if (sibling) {
    for (const rel of [
      "webhook_server.py",
      "deploy/trading-deploy.sh",
      "deploy/systemd/msgflow-dynamic-worker.service.d/10-memory.conf",
      ".github/workflows/deploy.yml",
    ]) {
      assert.equal(
        readFileSync(path.join(fixtureRoot, rel), "utf8"),
        readFileSync(path.join(root, rel), "utf8"),
        `tests/fixtures/trading-release-guard/${rel} drifted from the sibling checkout`,
      );
    }
  }
  assert.match(
    webhook,
    /"error": "manual deployment is disabled"/,
    "the manual deploy route no longer refuses loudly",
  );
  // Only the gitlab route still starts threads for the disabled deployer; a
  // request must never be able to.
  const routeBodies = webhook.split("@app.route(").slice(1);
  const manualRoute = routeBodies.find((part) => part.includes("'/deploy/manual'"));
  assert.ok(manualRoute, "the manual deploy route is missing");
  assert.ok(
    manualRoute.includes("410"),
    "the manual deploy route must answer 410 Gone",
  );
  assert.ok(
    !/threading\.Thread\(target=deploy, daemon=True\)/.test(manualRoute),
    "the manual deploy route can still start a deploy thread",
  );
  assert.ok(
    !/threading\.Thread\(target=deploy, daemon=True\)/.test(
      webhook.replace(/def gitlab_webhook\(\):[\s\S]*?\n@webhook/, ""),
    ),
    "a non-gitlab webhook route can still start a deploy thread",
  );
  assert.match(
    webhook,
    /GitHub Actions owns Trading deployment/,
    "the webhook no longer names the owning release path",
  );

  // trading-deploy.sh must refuse a hand-run invocation. CI identifies itself
  // with MSGFLOW_CI_RELEASE=1; the workflow is the only place that sets it.
  const deploySh = readFileSync(
    path.join(base, "deploy", "trading-deploy.sh"),
    "utf8",
  );
  assert.match(deploySh, /MSGFLOW_CI_RELEASE/);
  assert.ok(
    deploySh.includes("trading-deploy.sh refused: manual deployment is disabled"),
    "trading-deploy.sh no longer refuses a hand run",
  );
  const tradingWorkflow = readFileSync(
    path.join(base, ".github", "workflows", "deploy.yml"),
    "utf8",
  );
  assert.match(
    tradingWorkflow,
    /MSGFLOW_CI_RELEASE=1 SOURCE_DIR=/,
    "the CI call to trading-deploy.sh no longer identifies itself",
  );
});
