import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";

import {
  bearerTokensEqual,
  requireAnyBearerSecret,
  requireBearerSecret,
} from "../../src/lib/bearer-auth";

function request(token?: string): NextRequest {
  return new NextRequest("https://msgflow.test/api/internal", {
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
}

function withEnv<T>(values: Record<string, string | undefined>, fn: () => T): T {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("compares bearer tokens without accepting a prefix or different length", () => {
  assert.equal(bearerTokensEqual("expected-secret", "expected-secret"), true);
  assert.equal(bearerTokensEqual("expected-secret", "expected"), false);
  assert.equal(bearerTokensEqual("expected-secret", "expected-secret-extra"), false);
  assert.equal(bearerTokensEqual("expected-secret", null), false);
});

test("requires a configured bearer secret", () => {
  withEnv({ TEST_BEARER_SECRET: undefined }, () => {
    assert.equal(requireBearerSecret(request("anything"), "TEST_BEARER_SECRET")?.status, 503);
  });

  withEnv({ TEST_BEARER_SECRET: "secret-a" }, () => {
    assert.equal(requireBearerSecret(request("wrong"), "TEST_BEARER_SECRET")?.status, 401);
    assert.equal(requireBearerSecret(request("secret-a"), "TEST_BEARER_SECRET"), null);
  });
});

test("allows a dedicated temperature secret during the ingest-secret migration", () => {
  withEnv({ STOCK_TEMPERATURE_PUSH_SECRET: "dedicated", INGEST_SECRET: "legacy" }, () => {
    assert.equal(
      requireAnyBearerSecret(request("dedicated"), ["STOCK_TEMPERATURE_PUSH_SECRET", "INGEST_SECRET"]),
      null,
    );
    assert.equal(
      requireAnyBearerSecret(request("legacy"), ["STOCK_TEMPERATURE_PUSH_SECRET", "INGEST_SECRET"]),
      null,
    );
    assert.equal(
      requireAnyBearerSecret(request("wrong"), ["STOCK_TEMPERATURE_PUSH_SECRET", "INGEST_SECRET"] )?.status,
      401,
    );
  });
});
