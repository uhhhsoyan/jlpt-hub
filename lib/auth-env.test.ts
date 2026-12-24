import { test } from "node:test";
import assert from "node:assert/strict";
import { isOwnerEmail, parseTrustedOrigins, readAuthEnv } from "./auth-env.ts";

const FULL = {
  BETTER_AUTH_SECRET: "s3cret",
  BETTER_AUTH_URL: "http://localhost:3000",
  HUB_OWNER_EMAIL: "Owner@Example.com",
};

test("missing env is reported by name, blank counts as missing", () => {
  assert.deepEqual(readAuthEnv({}), {
    ok: false,
    missing: ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "HUB_OWNER_EMAIL"],
  });
  assert.deepEqual(readAuthEnv({ ...FULL, BETTER_AUTH_SECRET: "  " }), { ok: false, missing: ["BETTER_AUTH_SECRET"] });
  assert.deepEqual(readAuthEnv({ ...FULL, BETTER_AUTH_URL: "" }), { ok: false, missing: ["BETTER_AUTH_URL"] });
  assert.deepEqual(readAuthEnv({ ...FULL, HUB_OWNER_EMAIL: undefined }), { ok: false, missing: ["HUB_OWNER_EMAIL"] });
});

test("a full env is normalized: owner email lowercased, URL without trailing slash", () => {
  assert.deepEqual(readAuthEnv({ ...FULL, BETTER_AUTH_URL: "https://hub.example.com/" }), {
    ok: true,
    env: {
      secret: "s3cret",
      baseURL: "https://hub.example.com",
      ownerEmail: "owner@example.com",
      trustedOrigins: [],
    },
  });
});

test("trusted origins: comma separated, trimmed, de-duplicated", () => {
  assert.deepEqual(parseTrustedOrigins(undefined), []);
  assert.deepEqual(parseTrustedOrigins(""), []);
  assert.deepEqual(parseTrustedOrigins(" , ,"), []);
  assert.deepEqual(
    parseTrustedOrigins("https://a.vercel.app, https://hub.example.com/ ,https://a.vercel.app"),
    ["https://a.vercel.app", "https://hub.example.com"],
  );
  const result = readAuthEnv({ ...FULL, AUTH_TRUSTED_ORIGINS: "https://a.vercel.app" });
  assert.ok(result.ok);
  assert.deepEqual(result.env.trustedOrigins, ["https://a.vercel.app"]);
});

test("only the owner's email may have an account", () => {
  assert.equal(isOwnerEmail("owner@example.com", "owner@example.com"), true);
  assert.equal(isOwnerEmail(" OWNER@example.com ", "owner@Example.com"), true);
  assert.equal(isOwnerEmail("other@example.com", "owner@example.com"), false);
  assert.equal(isOwnerEmail("owner@example.com.evil", "owner@example.com"), false);
  // An unset owner lets nobody in, not even an empty email.
  assert.equal(isOwnerEmail("", ""), false);
  assert.equal(isOwnerEmail("owner@example.com", ""), false);
  assert.equal(isOwnerEmail("owner@example.com", "  "), false);
  assert.equal(isOwnerEmail(undefined, "owner@example.com"), false);
});
