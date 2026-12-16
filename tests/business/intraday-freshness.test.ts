import assert from "node:assert/strict";
import test from "node:test";
import { classificationBacklog } from "@/lib/pipeline-freshness";

/**
 * The page has to say when it is behind.
 *
 * On 2026-12-16 the cron of the production host was dead from 12:57 CST.
 * The intraday page kept answering with the morning of the day - the rule
 * version was complete, the window had rows - and nobody could see that the
 * newest messages had never been classified. The oldest task that is still
 * waiting is the honest measure of that.
 */
const now = new Date("2026-12-16T07:00:00.000Z");

test("a backlog that waits longer than ten minutes is a backlog", () => {
  const backlog = classificationBacklog(
    {
      isToday: true,
      oldestPendingTaskAt: "2026-12-16T06:30:00.000Z",
      pendingTaskCount: 1927,
    },
    now,
  );
  assert.ok(backlog);
  assert.equal(backlog?.minutes, 30);
  assert.equal(backlog?.count, 1927);
});

test("the normal churn of the drain is not a backlog", () => {
  // The drain runs every two minutes, so a task that waits a few minutes is
  // the queue working, not a broken pipeline.
  assert.equal(
    classificationBacklog(
      {
        isToday: true,
        oldestPendingTaskAt: "2026-12-16T06:57:00.000Z",
        pendingTaskCount: 3,
      },
      now,
    ),
    null,
  );
});

test("an archived day is never behind", () => {
  assert.equal(
    classificationBacklog(
      {
        isToday: false,
        oldestPendingTaskAt: "2026-12-16T05:00:00.000Z",
        pendingTaskCount: 100,
      },
      now,
    ),
    null,
  );
});

test("nothing pending means nothing to say", () => {
  assert.equal(
    classificationBacklog({ isToday: true, oldestPendingTaskAt: null }, now),
    null,
  );
});
