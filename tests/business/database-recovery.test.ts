import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const repo = process.cwd();
const compose = readFileSync(path.join(repo, "deploy", "debian", "docker-compose.yml"), "utf8");
const cron = readFileSync(path.join(repo, "deploy", "debian", "msgflow-cron"), "utf8");

test("the database archives its write ahead log, so a moment can be restored", () => {
  assert.match(compose, /archive_mode=on/, "the write ahead log is not archived");
  assert.match(compose, /archive_command=/, "no archive command is configured");
  assert.match(compose, /restore_command=/, "no restore command is configured");
  assert.match(
    compose,
    /\/app\/backups\/wal:\/var\/lib\/postgresql\/wal/,
    "the archive does not live on the host",
  );
});

test("the recovery pieces are installed and scheduled", () => {
  for (const script of [
    "scripts/take-base-backup.sh",
    "scripts/rotate-wal-archive.sh",
    "scripts/wal-archive-setup.sh",
    "scripts/pitr-drill.sh",
    "scripts/offsite-backup.sh",
  ]) {
    assert.ok(existsSync(path.join(repo, script)), `${script} is missing`);
  }
  const rows = cron.split("\n").filter((line) => !line.trimStart().startsWith("#"));
  assert.ok(
    rows.some((line) => line.includes("take-base-backup.sh")),
    "the nightly base backup is not scheduled",
  );
  assert.ok(
    rows.some((line) => line.includes("rotate-wal-archive.sh")),
    "the write ahead log archive is never trimmed",
  );
});
