import { test } from "node:test";
import assert from "node:assert/strict";
import { LOGIN_PATH, isPublicPath, loginHref, safeNextPath } from "./auth-paths.ts";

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
    "/api/auth/get-session",
    "/api/auth/sign-in/email",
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
    "/api/auth",
    "/api/authx/get-session",
    "/api/other",
    "/loginx",
    "/mcpx",
    "/favicon.ico/x",
  ]) {
    assert.equal(isPublicPath(p), false, `${p} should need a session`);
  }
});
