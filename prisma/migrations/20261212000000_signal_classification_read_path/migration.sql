-- Page reads filter the current rule/context directly by action and time.
-- The older outcome-first index forces PostgreSQL to scan every classified
-- row before applying the action predicate.
CREATE INDEX IF NOT EXISTS "SignalClassification_rule_context_action_time_channel_idx"
  ON "SignalClassification"(
    "ruleVersion",
    "signalContextVersion",
    "action",
    "messageAt" DESC,
    "channelId"
  );
