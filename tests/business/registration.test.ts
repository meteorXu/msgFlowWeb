import assert from "node:assert/strict";
import test from "node:test";
import {
  generateInviteCode,
  parseRegisterCode,
  registerCodeKey,
} from "@/lib/registration";
import { validateUsernamePolicy } from "@/lib/username-policy";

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

test("validateUsernamePolicy requires latin username starting with a letter", () => {
  assert.equal(validateUsernamePolicy("abc123").ok, true);
  assert.equal(validateUsernamePolicy("User_01").username, "user_01");
  assert.equal(validateUsernamePolicy("user_01").ok, true);

  assert.equal(validateUsernamePolicy("abc12").ok, false);
  assert.equal(validateUsernamePolicy("1abcde").ok, false);
  assert.equal(validateUsernamePolicy("用户abc123").ok, false);
  assert.equal(validateUsernamePolicy("abc-123").ok, false);
});
