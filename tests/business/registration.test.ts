import assert from "node:assert/strict";
import test from "node:test";
import {
  generateInviteCode,
  parseRegisterCode,
  registerCodeKey,
} from "@/lib/registration";

test("registerCodeKey hashes email into a stable non-PII key", () => {
  const key = registerCodeKey("User@Example.com");

  assert.equal(key, registerCodeKey("User@Example.com"));
  assert.match(key, /^register_code:[a-f0-9]{24}$/);
  assert.equal(key.includes("User@Example.com"), false);
});

test("parseRegisterCode accepts only complete registration code payloads", () => {
  assert.deepEqual(parseRegisterCode(JSON.stringify({
    code: "123456",
    email: "user@example.com",
    expiresAt: 123,
    sentAt: 100,
  })), {
    code: "123456",
    email: "user@example.com",
    expiresAt: 123,
    sentAt: 100,
  });

  assert.equal(parseRegisterCode("{bad json"), null);
  assert.equal(parseRegisterCode(JSON.stringify({ code: "123456", email: "user@example.com" })), null);
});

test("generateInviteCode preserves the existing six-character uppercase format", () => {
  for (let i = 0; i < 20; i++) {
    assert.match(generateInviteCode(), /^[A-Z0-9]{6}$/);
  }
});
