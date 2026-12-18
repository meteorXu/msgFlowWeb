import { PrismaClient } from "@prisma/client";

const expectedColumns = {
  PaperRebuildJob: [
    "channelId",
    "signalContextVersion",
    "needsClassification",
    "requestVersion",
    "status",
    "attempts",
    "availableAt",
    "claimedAt",
    "claimToken",
    "completedVersion",
    "affectedFrom",
  ],
  Channel: [
    "signalContextVersion",
    "signalsEnabled",
    "descriptionSource",
    "descriptionRuleVersion",
    "descriptionSignalContextVersion",
    "descriptionGeneratedAt",
    "descriptionGenerationError",
  ],
  ChannelProfileEvidence: [
    "channelId",
    "classificationId",
    "sourceTable",
    "sourceId",
    "messageId",
    "originalMessageId",
    "feishuMsgId",
    "messageAt",
    "excerpt",
    "matchedJson",
    "evidenceJson",
    "contextJson",
    "ruleVersion",
    "signalContextVersion",
    "createdAt",
  ],
  PaperSignal: [
    "signalContextVersion",
    "eligibilitySource",
    "eligibilityReason",
  ],
  PaperRejectedSignal: ["signalContextVersion"],
  SignalClassification: ["signalContextVersion"],
  SignalClassificationTask: [
    "sourceTable",
    "sourceId",
    "channelId",
    "ruleVersion",
    "signalContextVersion",
    "reason",
    "status",
    "attempts",
    "availableAt",
    "claimedAt",
    "claimToken",
    "lastError",
  ],
  DataAuditLog: [
    "tableName",
    "operation",
    "rowId",
    "actor",
    "sessionUser",
    "applicationName",
    "clientAddr",
    "statement",
    "at",
  ],
  SignalClassificationRun: [
    "channelId",
    "signalContextVersion",
    "initialMessageCursor",
    "initialHistoryCursor",
  ],
};
const expectedIndexes = [
  "Channel_signalsEnabled_isActive_isListed_category_idx",
  'PaperRebuildJob_channelId_key',
  "PaperRebuildJob_status_availableAt_idx",
  "PaperRebuildJob_channelId_status_idx",
  "SignalClassification_channel_source_rule_context_key",
  "SignalClassification_rule_context_action_time_channel_idx",
  "SignalClassificationTask_source_key",
  "SignalClassificationTask_status_available_idx",
  "SignalClassificationTask_channel_status_idx",
  "PaperSignal_channel_source_parser_context_key",
  "ChannelProfileEvidence_source_context_key",
  "ChannelProfileEvidence_channel_context_time_idx",
  "MessageImage_imageKey_idx",
  "PageEvent_userId_createdAt_idx",
  "PageEvent_createdAt_idx",
  "DataAuditLog_tableName_at_idx",
  "DataAuditLog_at_idx",
];
const forbiddenIndexes = [
  "SignalClassification_source_rule_context_key",
  "PaperSignal_source_parser_context_key",
  "MessageHistory_imagesJson_trgm_idx",
  "MessageHistory_linksJson_trgm_idx",
  "MessageHistory_artifactsJson_trgm_idx",
  "MessageLink_extractedText_trgm_idx",
  "PageEvent_eventType_path_createdAt_idx",
  "PageEvent_path_createdAt_idx",
  "PageEvent_eventType_createdAt_idx",
  "OcrFailureEvent_requestStatus_occurredAt_idx",
];
const forbiddenConstraints = ["SignalOverride_messageId_fkey"];
// The user tables must reference "User" everywhere, not only in production:
// the foreign keys are what turn "a user was deleted" into "the subscriptions
// of that user were deleted as well", and a database without them loses the
// whole class of accident.
const expectedUserForeignKeys = [
  "Subscription_userId_fkey",
  "PointsHistory_userId_fkey",
  "ChannelStar_userId_fkey",
  "PageEvent_userId_fkey",
];

const prisma = new PrismaClient();

try {
  const columns = await prisma.$queryRaw`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
  `;
  const indexes = await prisma.$queryRaw`
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = current_schema()
  `;
  const constraints = await prisma.$queryRaw`
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = '"SignalOverride"'::regclass
  `;
  const actualColumns = new Set(columns.map((row) => `${row.table_name}.${row.column_name}`));
  const actualIndexes = new Set(indexes.map((row) => row.indexname));
  const userConstraints = await prisma.$queryRaw`
    SELECT conname, confdeltype
    FROM pg_constraint
    WHERE confrelid = '"User"'::regclass
  `;
  const actualConstraints = new Set(constraints.map((row) => row.conname));
  const actualUserForeignKeys = new Set(userConstraints.map((row) => row.conname));
  // "r" is ON DELETE RESTRICT. A cascade here would let one statement empty
  // four tables, which is exactly what happened on 2026-12-13.
  const cascadingUserForeignKeys = userConstraints
    .filter((row) => row.confdeltype === "c")
    .map((row) => row.conname);
  const missingColumns = Object.entries(expectedColumns).flatMap(([table, names]) =>
    names.filter((name) => !actualColumns.has(`${table}.${name}`)).map((name) => `${table}.${name}`),
  );
  const missingIndexes = expectedIndexes.filter((name) => !actualIndexes.has(name));
  const missingUserForeignKeys = expectedUserForeignKeys.filter(
    (name) => !actualUserForeignKeys.has(name),
  );
  const unexpectedIndexes = forbiddenIndexes.filter((name) => actualIndexes.has(name));
  const unexpectedConstraints = forbiddenConstraints.filter((name) => actualConstraints.has(name));
  const failures = [
    ...missingColumns.map((name) => `missing ${name}`),
    ...missingUserForeignKeys.map((name) => `missing ${name}`),
    ...cascadingUserForeignKeys.map((name) => `${name} still cascades`),
    ...missingIndexes.map((name) => `missing index ${name}`),
    ...unexpectedIndexes.map((name) => `unexpected index ${name}`),
    ...unexpectedConstraints.map((name) => `unexpected constraint ${name}`),
  ];

  console.log(`Checked columns: ${Object.entries(expectedColumns).map(([table, names]) => `${table}.${names.join("/")}`).join(", ")}`);
  console.log(`Checked indexes: ${expectedIndexes.join(", ")}`);

  if (failures.length > 0) {
    throw new Error(`Migrated schema context check failed: ${failures.join(", ")}`);
  }

  console.log("Schema context verification passed.");
} finally {
  await prisma.$disconnect();
}
