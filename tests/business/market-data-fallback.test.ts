import assert from "node:assert/strict";
import test from "node:test";

import {
  fetchMainInflowFromDatacenter,
  fetchTurnoverFromSina,
} from "@/lib/market-data";

/**
 * 东财的 push2/push2delay 在生产机上时通时不通，两张榜必须有备用源。
 * 这里用假 fetch 验证备用源的解析：主源挂掉时，榜单不能整张空掉。
 */

function stubFetch(payload: unknown) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  const stub: typeof globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    calls.push(url);
    return {
      ok: true,
      status: 200,
      text: async () => (typeof payload === "string" ? payload : JSON.stringify(payload)),
    } as Response;
  };
  globalThis.fetch = stub;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test("main-inflow fallback reads EastMoney datacenter PRIME_INFLOW", async () => {
  const stub = stubFetch({
    success: true,
    result: {
      data: [
        {
          SECURITY_CODE: "300308",
          SECURITY_NAME_ABBR: "中际旭创",
          CLOSE_PRICE: 516.15,
          CHANGE_RATE: 19.9847,
          PRIME_INFLOW: 3769285632,
        },
        // 北交所：口径和东财那套 fs 不一致，要滤掉
        { SECURITY_CODE: "920000", SECURITY_NAME_ABBR: "安徽凤凰", PRIME_INFLOW: 999999999 },
      ],
    },
  });
  try {
    const rows = await fetchMainInflowFromDatacenter("2026-11-27", 10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].f12, "300308");
    assert.equal(rows[0].f14, "中际旭创");
    assert.equal(rows[0].f62, 3769285632);
    assert.equal(rows[0].f2, 516.15);
    assert.ok(stub.calls[0].includes("RPT_DMSK_TS_STOCKNEW"));
    assert.ok(stub.calls[0].includes("PRIME_INFLOW"));
  } finally {
    stub.restore();
  }
});

test("turnover fallback reads the Sina amount ranking", async () => {
  const stub = stubFetch([
    {
      symbol: "sz300308",
      code: "300308",
      name: "中际旭创",
      trade: "516.150",
      changepercent: 19.985,
      amount: 33396778706,
    },
  ]);
  try {
    const rows = await fetchTurnoverFromSina(10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].f12, "300308");
    assert.equal(rows[0].f6, 33396778706);
    assert.equal(rows[0].f3, 19.985);
    assert.ok(stub.calls[0].includes("sort=amount"));
  } finally {
    stub.restore();
  }
});

test("an empty fallback response is an error, not an empty ranking", async () => {
  const stub = stubFetch({ success: false, message: "no data" });
  try {
    await assert.rejects(() => fetchMainInflowFromDatacenter("2026-11-27", 10));
  } finally {
    stub.restore();
  }
});
