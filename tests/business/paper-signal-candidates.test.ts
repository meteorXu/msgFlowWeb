import assert from "node:assert/strict";
import test from "node:test";
import {
  decidePaperEligibility,
  type PaperDigestVerdict,
} from "@/lib/paper-eligibility";
import {
  buildPaperSignalCandidateInput,
  buildPaperSignalCandidateWhere,
  classifyPaperCandidateDropReason,
  dedupePaperSignalCandidates,
  paperCandidateSubject,
  paperSignalCandidateKey,
  paperSignalCandidateListLimit,
  recordPaperSignalCandidates,
  upsertPaperSignalCandidates,
  type PaperCandidateSourceRow,
  type PaperSignalCandidateInput,
  type PaperSignalCandidateUpsertArgs,
  type PaperSignalCandidateWriter,
} from "@/lib/paper-signal-candidates";

function eligibility(overrides: {
  signalsEnabled?: boolean;
  ruleAction?: "buy" | "sell" | null;
  override?: "buy" | "sell" | "noise" | "plan" | null;
  digest?: PaperDigestVerdict;
  publishedDate?: string | null;
}) {
  return decidePaperEligibility({
    signalsEnabled: overrides.signalsEnabled ?? true,
    ruleAction: overrides.ruleAction === undefined ? "sell" : overrides.ruleAction,
    override: overrides.override ?? null,
    digest: overrides.digest ?? "no_digest",
    publishedDate: overrides.publishedDate === undefined ? "2026-12-20" : overrides.publishedDate,
  });
}

function row(overrides: Partial<PaperCandidateSourceRow> = {}): PaperCandidateSourceRow {
  return {
    channelId: "ch-1",
    channelName: "盘面说",
    kolNickname: null,
    messageId: "msg-1",
    sourceTable: "Message",
    sourceId: "msg-1",
    signalContextVersion: 3,
    ruleAction: "sell",
    publishedDate: "2026-12-20",
    signalAt: new Date("2026-12-20T02:00:00.000Z"),
    digestVerdict: "unreviewed",
    eligibility: eligibility({ digest: "unreviewed" }),
    content: "卖出 贵州茅台",
    ...overrides,
  };
}

function fakeWriter() {
  const calls: PaperSignalCandidateUpsertArgs[] = [];
  const db: PaperSignalCandidateWriter = {
    paperSignalCandidate: {
      async upsert(args) {
        calls.push(args);
        return { id: `row-${calls.length}` };
      },
    },
  };
  return { db, calls };
}

const RESOLVED = {
  subjectResolved: true,
  subjectCode: "600519",
  subjectName: "贵州茅台",
  subjectNote: null,
};

test("原因分类：未评审 / 无汇总 / 噪音 / 人工否决 / 频道关闭各有归类", () => {
  assert.equal(
    classifyPaperCandidateDropReason({ eligibility: eligibility({ digest: "unreviewed" }) }),
    "digest_unreviewed",
  );
  assert.equal(
    classifyPaperCandidateDropReason({ eligibility: eligibility({ digest: "noise" }) }),
    "digest_noise",
  );
  assert.equal(
    classifyPaperCandidateDropReason({ eligibility: eligibility({ digest: "no_digest" }) }),
    "digest_missing",
  );
  assert.equal(
    classifyPaperCandidateDropReason({
      eligibility: eligibility({ digest: "no_digest", publishedDate: null }),
    }),
    "missing_published_date",
  );
  assert.equal(
    classifyPaperCandidateDropReason({
      eligibility: eligibility({ digest: "confirmed", override: "noise" }),
    }),
    "manual_override_veto",
  );
  assert.equal(
    classifyPaperCandidateDropReason({
      eligibility: eligibility({ signalsEnabled: false, digest: "confirmed" }),
    }),
    "channel_disabled",
  );
});

test("原因分类：可执行候选没有丢弃原因", () => {
  assert.equal(
    classifyPaperCandidateDropReason({ eligibility: eligibility({ digest: "confirmed" }) }),
    null,
  );
  assert.equal(
    classifyPaperCandidateDropReason({
      eligibility: eligibility({ digest: "no_digest", publishedDate: "2026-12-17" }),
    }),
    null,
  );
});

test("只有规则买卖候选才落库，其他行返回 null", () => {
  assert.equal(buildPaperSignalCandidateInput({ row: row({ ruleAction: null }), subject: RESOLVED }), null);
  assert.equal(buildPaperSignalCandidateInput({ row: row({ ruleAction: "plan" }), subject: RESOLVED }), null);

  const input = buildPaperSignalCandidateInput({
    row: row({ digestVerdict: "noise", eligibility: eligibility({ digest: "noise" }) }),
    subject: RESOLVED,
    ruleVersion: "2026-12-22.v24",
  });
  assert.ok(input);
  assert.equal(input.ruleAction, "sell");
  assert.equal(input.dropReason, "digest_noise");
  assert.equal(input.executable, false);
  assert.equal(input.digestVerdict, "noise");
  assert.equal(input.eligibilitySource, "digest_rejected");
  assert.equal(input.eligibilityReason, "digest_noise");
  assert.equal(input.subjectResolved, true);
  assert.equal(input.ruleVersion, "2026-12-22.v24");
});

test("落库幂等：同一候选重复写入只更新同一行", async () => {
  const { db, calls } = fakeWriter();
  const input = buildPaperSignalCandidateInput({ row: row(), subject: RESOLVED });
  assert.ok(input);

  const first = await upsertPaperSignalCandidates([input], db);
  const second = await upsertPaperSignalCandidates([input], db);

  assert.equal(first.upserted, 1);
  assert.equal(second.upserted, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0]!.where, calls[1]!.where);
  assert.deepEqual(calls[0]!.where.channelId_messageId_signalContextVersion, {
    channelId: "ch-1",
    messageId: "msg-1",
    signalContextVersion: 3,
  });
  // create 与 update 使用同一份数据：重复执行不会产生第二行，也不会留下旧值。
  assert.deepEqual(calls[0]!.create, calls[1]!.update);
});

test("落库幂等：同一批次内按唯一键去重，context 变化算另一条", () => {
  const base = buildPaperSignalCandidateInput({ row: row(), subject: RESOLVED })!;
  const duplicate = buildPaperSignalCandidateInput({ row: row(), subject: RESOLVED })!;
  const otherContext = buildPaperSignalCandidateInput({
    row: row({ signalContextVersion: 4 }),
    subject: RESOLVED,
  })!;
  const otherChannel = buildPaperSignalCandidateInput({
    row: row({ channelId: "ch-2" }),
    subject: RESOLVED,
  })!;

  const unique = dedupePaperSignalCandidates([base, duplicate, otherContext, otherChannel]);
  assert.equal(unique.length, 3);
  assert.equal(new Set(unique.map(paperSignalCandidateKey)).size, 3);
});

test("recordPaperSignalCandidates 只为买卖候选解析标的", async () => {
  const { db, calls } = fakeWriter();
  const resolvedFor: string[] = [];
  const written = await recordPaperSignalCandidates({
    rows: [
      row({ messageId: "msg-1", ruleAction: "sell" }),
      row({ messageId: "msg-2", ruleAction: null }),
      row({ messageId: "msg-3", ruleAction: "buy" }),
    ],
    resolveSubject: (candidate) => {
      resolvedFor.push(candidate.messageId ?? candidate.sourceId);
      return RESOLVED;
    },
    db,
  });

  assert.deepEqual(resolvedFor, ["msg-1", "msg-3"]);
  assert.equal(written.upserted, 2);
  assert.equal(calls.length, 2);
});

test("标的解析结果：可执行 / issue / 无标的指令 / ETF / 无标的", () => {
  assert.deepEqual(
    paperCandidateSubject({
      executable: [{ code: "600519", name: "贵州茅台" }],
      issues: [],
      etfs: [],
    }),
    RESOLVED,
  );

  assert.deepEqual(
    paperCandidateSubject({
      executable: [
        { code: "600519", name: "贵州茅台" },
        { code: "000001", name: "平安银行" },
      ],
      issues: [],
      etfs: [],
    }).subjectNote,
    "共 2 个标的：600519、000001",
  );

  const issue = paperCandidateSubject({
    executable: [],
    issues: [{ code: "600519", name: "贵州茅台", reason: "rejected_no_action" }],
    etfs: [],
  });
  assert.equal(issue.subjectResolved, false);
  assert.equal(issue.subjectCode, "600519");
  assert.equal(issue.subjectNote, "rejected_no_action");

  const blocked = paperCandidateSubject({
    executable: [],
    issues: [],
    etfs: [],
    blockedTargetless: { reason: "rejected_ambiguous_action", action: "buy" },
  });
  assert.equal(blocked.subjectResolved, false);
  assert.equal(blocked.subjectNote, "无标的指令：rejected_ambiguous_action");

  const etf = paperCandidateSubject({
    executable: [],
    issues: [],
    etfs: [{ code: "512880", name: "ETF 512880" }],
  });
  assert.equal(etf.subjectResolved, false);
  assert.equal(etf.subjectNote, "etf_only");

  const none = paperCandidateSubject({ executable: [], issues: [], etfs: [] });
  assert.equal(none.subjectResolved, false);
  assert.equal(none.subjectNote, "no_subject");
});

test("筛选：默认只看被丢弃的候选", () => {
  assert.deepEqual(buildPaperSignalCandidateWhere({}), { executable: false });
  assert.deepEqual(buildPaperSignalCandidateWhere({ onlyDropped: false }), {});
});

test("筛选：频道 / 日期 / 丢弃原因 / digest 判定", () => {
  const where = buildPaperSignalCandidateWhere({
    channelId: " ch-1 ",
    from: "2026-12-15",
    to: "2026-12-29",
    dropReason: "digest_unreviewed",
    digestVerdict: "unreviewed,no_digest",
    onlyDropped: true,
  });
  assert.deepEqual(where, {
    channelId: "ch-1",
    publishedDate: { gte: "2026-12-15", lte: "2026-12-29" },
    dropReason: "digest_unreviewed",
    digestVerdict: { in: ["unreviewed", "no_digest"] },
    executable: false,
  });
});

test("筛选：多值丢弃原因用 in，空值不产生条件", () => {
  const where = buildPaperSignalCandidateWhere({
    dropReason: "digest_noise, digest_missing ,",
    digestVerdict: "  ",
    from: "",
    onlyDropped: false,
  });
  assert.deepEqual(where, {
    dropReason: { in: ["digest_noise", "digest_missing"] },
  });
});

test("列表上限被夹在 1..500", () => {
  assert.equal(paperSignalCandidateListLimit(undefined), 200);
  assert.equal(paperSignalCandidateListLimit(0), 200);
  assert.equal(paperSignalCandidateListLimit(50), 50);
  assert.equal(paperSignalCandidateListLimit(9999), 500);
});

test("写入数据包含全部审计字段", async () => {
  const input: PaperSignalCandidateInput = buildPaperSignalCandidateInput({
    row: row(),
    subject: RESOLVED,
  })!;
  const { db, calls } = fakeWriter();
  await upsertPaperSignalCandidates([input], db);
  const data = calls[0]!.create;
  for (const field of [
    "channelId",
    "channelName",
    "messageId",
    "sourceTable",
    "sourceId",
    "signalContextVersion",
    "ruleAction",
    "publishedDate",
    "signalAt",
    "digestVerdict",
    "eligibilitySource",
    "eligibilityReason",
    "executable",
    "dropReason",
    "subjectResolved",
    "subjectCode",
    "subjectName",
    "subjectNote",
    "content",
    "ruleVersion",
  ]) {
    assert.ok(field in data, field);
  }
});