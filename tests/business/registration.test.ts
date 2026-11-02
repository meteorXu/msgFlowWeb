import assert from "node:assert/strict";
import test from "node:test";
import {
  generateInviteCode,
  hashRegistrationCode,
  registrationCodeMatches,
} from "@/lib/registration";
import { validateUsernamePolicy } from "@/lib/username-policy";

test("registration codes are stored as bcrypt hashes", async () => {
  const code = "123456";
  const hash = await hashRegistrationCode(code);

  assert.notEqual(hash, code);
  assert.match(hash, /^\$2[aby]\$/);
  assert.equal(await registrationCodeMatches(code, hash), true);
  assert.equal(await registrationCodeMatches("654321", hash), false);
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
