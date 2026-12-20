import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOGIN_PATH,
  SESSION_MAX_AGE_S,
  isPublicPath,
  loginHref,
  passwordMatches,
  readAuthConfig,
  safeNextPath,
  signSessionToken,
  verifySessionToken,
} from "./auth-core.ts";

const SECRET = "test-secret-not-a-real-one";
const NOW = 1_800_000_000;

test("a freshly signed token verifies and carries its issue time", () => {
  const token = signSessionToken(SECRET, NOW);
  assert.match(token, /^\d+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(verifySessionToken(token, SECRET, NOW), { issuedAt: NOW });
  assert.deepEqual(verifySessionToken(token, SECRET, NOW + 3600), { issuedAt: NOW });
});

test("the default issue time is now", () => {
  const token = signSessionToken(SECRET);
  assert.ok(verifySessionToken(token, SECRET));
});

test("a tampered token is rejected", () => {
  const token = signSessionToken(SECRET, NOW);
  const [iat, sig] = token.split(".");
  // Moving the issue time forward to stretch the session breaks the signature.
  assert.equal(verifySessionToken(`${Number(iat) + 86_400}.${sig}`, SECRET, NOW), null);
  // One changed signature character, first or last (the last one also carries padding bits).
  const swap = (c: string) => (c === "A" ? "B" : "A");
  assert.equal(verifySessionToken(`${iat}.${swap(sig[0])}${sig.slice(1)}`, SECRET, NOW), null);
  assert.equal(verifySessionToken(`${iat}.${sig.slice(0, -1)}${swap(sig.at(-1) ?? "")}`, SECRET, NOW), null);
  // Shape problems.
  assert.equal(verifySessionToken(`${iat}.${sig}x`, SECRET, NOW), null);
  assert.equal(verifySessionToken(`${iat}`, SECRET, NOW), null);
  assert.equal(verifySessionToken(`-${iat}.${sig}`, SECRET, NOW), null);
  assert.equal(verifySessionToken(`${iat}.${sig}.extra`, SECRET, NOW), null);
  assert.equal(verifySessionToken("", SECRET, NOW), null);
  assert.equal(verifySessionToken(undefined, SECRET, NOW), null);
  assert.equal(verifySessionToken(null, SECRET, NOW), null);
});

test("a token signed with another secret is rejected", () => {
  const token = signSessionToken("some-other-secret", NOW);
  assert.equal(verifySessionToken(token, SECRET, NOW), null);
});

test("a token expires after the max age", () => {
  const token = signSessionToken(SECRET, NOW);
  assert.ok(verifySessionToken(token, SECRET, NOW + SESSION_MAX_AGE_S - 1));
  assert.equal(verifySessionToken(token, SECRET, NOW + SESSION_MAX_AGE_S), null);
  assert.equal(verifySessionToken(token, SECRET, NOW + SESSION_MAX_AGE_S * 2), null);
});

test("a token issued in the future is rejected beyond a small skew", () => {
  assert.ok(verifySessionToken(signSessionToken(SECRET, NOW + 30), SECRET, NOW));
  assert.equal(verifySessionToken(signSessionToken(SECRET, NOW + 3600), SECRET, NOW), null);
});

test("with no secret nothing signs and nothing verifies", () => {
  assert.throws(() => signSessionToken("", NOW), /SESSION_SECRET/);
  const token = signSessionToken(SECRET, NOW);
  assert.equal(verifySessionToken(token, "", NOW), null);
});

test("missing env is reported by name, blank counts as missing", () => {
  assert.deepEqual(readAuthConfig({}), { ok: false, missing: ["HUB_PASSWORD", "SESSION_SECRET"] });
  assert.deepEqual(readAuthConfig({ HUB_PASSWORD: "pw" }), { ok: false, missing: ["SESSION_SECRET"] });
  assert.deepEqual(readAuthConfig({ SESSION_SECRET: "s" }), { ok: false, missing: ["HUB_PASSWORD"] });
  assert.deepEqual(readAuthConfig({ HUB_PASSWORD: "  ", SESSION_SECRET: "s" }), { ok: false, missing: ["HUB_PASSWORD"] });
  assert.deepEqual(readAuthConfig({ HUB_PASSWORD: "pw", SESSION_SECRET: "s" }), {
    ok: true,
    config: { password: "pw", secret: "s" },
  });
});

test("the password must match exactly", () => {
  assert.equal(passwordMatches("correct horse", "correct horse", SECRET), true);
  assert.equal(passwordMatches("correct hors", "correct horse", SECRET), false);
  assert.equal(passwordMatches("Correct horse", "correct horse", SECRET), false);
  assert.equal(passwordMatches("", "correct horse", SECRET), false);
  // An unset password or secret never lets anyone in, not even with an empty guess.
  assert.equal(passwordMatches("", "", SECRET), false);
  assert.equal(passwordMatches("x", "x", ""), false);
});

test("next must be a same-origin path", () => {
  assert.equal(safeNextPath("/queue"), "/queue");
  assert.equal(safeNextPath("/practice/42?tab=1"), "/practice/42?tab=1");
  assert.equal(safeNextPath(undefined), "/");
  assert.equal(safeNextPath(null), "/");
  assert.equal(safeNextPath(""), "/");
  assert.equal(safeNextPath("queue"), "/");
  assert.equal(safeNextPath("https://evil.example/"), "/");
  assert.equal(safeNextPath("//evil.example"), "/");
  assert.equal(safeNextPath("/\\evil.example"), "/");
  assert.equal(safeNextPath("/ok\nLocation: x"), "/");
  assert.equal(safeNextPath(LOGIN_PATH), "/");
  assert.equal(safeNextPath(`${LOGIN_PATH}?next=/queue`), "/");
  assert.equal(safeNextPath("/loginx"), "/loginx");
});

test("the login link keeps slashes readable and drops a trivial next", () => {
  assert.equal(loginHref("/queue"), "/login?next=/queue");
  assert.equal(loginHref("/practice/42?tab=a b"), "/login?next=/practice/42%3Ftab%3Da%20b");
  assert.equal(loginHref("/"), "/login");
  assert.equal(loginHref(undefined), "/login");
  assert.equal(loginHref("//evil.example"), "/login");
});

test("public paths: login, the token-gated endpoints and static files", () => {
  for (const p of [
    "/login",
    "/mcp",
    "/api/cron/wanikani",
    "/.well-known/oauth-protected-resource",
    "/_next/static/chunks/main.js",
    "/_next/image",
    "/favicon.ico",
    "/sources/genki-1.jpg",
    "/practice/abc123/1.jpg",
    "/robots.txt",
  ]) {
    assert.equal(isPublicPath(p), true, `${p} should be public`);
  }
});

test("everything else needs a session", () => {
  for (const p of [
    "/",
    "/queue",
    "/queue/export",
    "/practice",
    "/practice/42",
    "/sources",
    "/sources/genki-1",
    "/sources/new",
    "/insights",
    "/api/cron",
    "/api/other",
    "/loginx",
    "/mcpx",
    "/favicon.ico/x",
  ]) {
    assert.equal(isPublicPath(p), false, `${p} should need a session`);
  }
});
