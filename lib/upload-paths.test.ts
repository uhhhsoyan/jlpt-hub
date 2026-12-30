import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baseContentType,
  contentTypeForPathname,
  isAllowedUploadPathname,
  isAllowedUploadType,
  parseStoredUpload,
  uploadPathname,
  validateUploadSet,
} from "./upload-paths.ts";

const ID = "0b9f4c2e-7d1a-4e5b-9c3d-2f6a8b1e4d70";
const OTHER = "5e1d2c3b-4a59-4687-8766-554433221100";
const BLOB = "https://abc123xyz.public.blob.vercel-storage.com";

test("good pathnames", () => {
  for (const p of [
    `journal/${ID}/page-1.jpg`,
    `journal/${ID}/page-4.png`,
    `practice/${ID}/page-8.webp`,
    uploadPathname("practice", ID, 3),
  ]) {
    assert.equal(isAllowedUploadPathname(p), true, p);
  }
  assert.equal(uploadPathname("journal", ID, 2), `journal/${ID}/page-2.jpg`);
});

test("kind restricts the prefix", () => {
  assert.equal(isAllowedUploadPathname(`journal/${ID}/page-1.jpg`, "journal"), true);
  assert.equal(isAllowedUploadPathname(`journal/${ID}/page-1.jpg`, "practice"), false);
  assert.equal(isAllowedUploadPathname(`practice/${ID}/page-1.jpg`, "journal"), false);
});

test("traversal and odd shapes are refused", () => {
  for (const p of [
    `../journal/${ID}/page-1.jpg`,
    `journal/../${ID}/page-1.jpg`,
    `journal/${ID}/../page-1.jpg`,
    `journal/${ID}/page-1.jpg/../../x.jpg`,
    `/journal/${ID}/page-1.jpg`,
    `journal//${ID}/page-1.jpg`,
    `journal/${ID}/sub/page-1.jpg`,
    `journal/${ID}/page-1.jpg\n`,
    `journal/${ID}/page-1.jpg?x=1`,
    `journal/${ID}\\page-1.jpg`,
    "journal/------------------------------------/page-1.jpg",
    "",
  ]) {
    assert.equal(isAllowedUploadPathname(p), false, JSON.stringify(p));
  }
});

test("wrong prefixes are refused", () => {
  for (const p of [`sources/${ID}/page-1.jpg`, `mined/${ID}/page-1.jpg`, `Journal/${ID}/page-1.jpg`, `${ID}/page-1.jpg`, `journals/${ID}/page-1.jpg`]) {
    assert.equal(isAllowedUploadPathname(p), false, p);
  }
});

test("page numbers are 1 to 8, and the extension is one of three", () => {
  for (const p of ["page-0.jpg", "page-9.jpg", "page-10.jpg", "page-01.jpg", "page-.jpg", "page-1.heic", "page-1.jpeg", "page-1.JPG", "page-1.gif", "page-1"]) {
    assert.equal(isAllowedUploadPathname(`journal/${ID}/${p}`), false, p);
  }
});

test("uppercase or malformed uuids are refused", () => {
  assert.equal(isAllowedUploadPathname(`journal/${ID.toUpperCase()}/page-1.jpg`), false);
  assert.equal(isAllowedUploadPathname(`journal/${ID.slice(0, 35)}/page-1.jpg`), false);
  assert.equal(isAllowedUploadPathname(`journal/${ID}0/page-1.jpg`), false);
  assert.equal(isAllowedUploadPathname(`journal/${ID.replace(/-/g, "a")}/page-1.jpg`), false);
});

test("content types: three images, parameters and case ignored", () => {
  assert.equal(isAllowedUploadType("image/jpeg"), true);
  assert.equal(isAllowedUploadType("image/png"), true);
  assert.equal(isAllowedUploadType("image/webp"), true);
  assert.equal(isAllowedUploadType("IMAGE/JPEG; charset=binary"), true);
  for (const t of ["image/heic", "image/heif", "image/gif", "application/octet-stream", "text/html", "", null, undefined]) {
    assert.equal(isAllowedUploadType(t), false, String(t));
  }
  assert.equal(baseContentType(" Image/PNG ;x=1"), "image/png");
  assert.equal(contentTypeForPathname(`journal/${ID}/page-1.png`), "image/png");
  assert.equal(contentTypeForPathname(`journal/${ID}/page-1.webp`), "image/webp");
  assert.equal(contentTypeForPathname(`journal/${ID}/page-1.jpg`), "image/jpeg");
});

test("stored paths: local and Blob forms parse, others do not", () => {
  assert.deepEqual(parseStoredUpload(`/journal/${ID}/page-2.jpg`), {
    kind: "journal",
    id: ID,
    page: 2,
    pathname: `journal/${ID}/page-2.jpg`,
    location: "local",
  });
  assert.deepEqual(parseStoredUpload(`${BLOB}/practice/${ID}/page-1.jpg`), {
    kind: "practice",
    id: ID,
    page: 1,
    pathname: `practice/${ID}/page-1.jpg`,
    location: "blob",
  });
  for (const s of [
    `http://abc.public.blob.vercel-storage.com/journal/${ID}/page-1.jpg`,
    `https://evil.example/journal/${ID}/page-1.jpg`,
    `https://abc.public.blob.vercel-storage.com.evil.example/journal/${ID}/page-1.jpg`,
    `https://user:pw@abc.public.blob.vercel-storage.com/journal/${ID}/page-1.jpg`,
    `https://abc.public.blob.vercel-storage.com:8443/journal/${ID}/page-1.jpg`,
    `${BLOB}/journal/${ID}/page-1.jpg?download=1`,
    `${BLOB}/journal/${ID}/page-1.jpg#x`,
    `${BLOB}/journal/${ID}/../${ID}/page-1.jpg`,
    `/journal/${ID}/../../../etc/passwd`,
    `//journal/${ID}/page-1.jpg`,
    `journal/${ID}/page-1.jpg`,
    "file:///etc/passwd",
    "",
  ]) {
    assert.equal(parseStoredUpload(s), null, s);
  }
});

test("an upload set: one id, pages 1..n in order, within the limit", () => {
  const paths = [1, 2, 3].map((n) => `/practice/${ID}/page-${n}.jpg`);
  assert.deepEqual(validateUploadSet(paths, "practice"), { ok: true, id: ID, paths });
  assert.equal(validateUploadSet([`${BLOB}/journal/${ID}/page-1.jpg`], "journal").ok, true);

  assert.equal(validateUploadSet([], "practice").ok, false);
  assert.equal(validateUploadSet("x", "practice").ok, false);
  assert.equal(validateUploadSet([42], "practice").ok, false);
  // wrong kind
  assert.equal(validateUploadSet([`/journal/${ID}/page-1.jpg`], "practice").ok, false);
  // two ids
  assert.equal(validateUploadSet([`/practice/${ID}/page-1.jpg`, `/practice/${OTHER}/page-2.jpg`], "practice").ok, false);
  // gaps, repeats, out of order
  assert.equal(validateUploadSet([`/practice/${ID}/page-2.jpg`], "practice").ok, false);
  assert.equal(validateUploadSet([`/practice/${ID}/page-1.jpg`, `/practice/${ID}/page-1.jpg`], "practice").ok, false);
  assert.equal(validateUploadSet([`/practice/${ID}/page-2.jpg`, `/practice/${ID}/page-1.jpg`], "practice").ok, false);
  // the journal takes at most 4
  const five = [1, 2, 3, 4, 5].map((n) => `/journal/${ID}/page-${n}.jpg`);
  const r = validateUploadSet(five, "journal");
  assert.equal(r.ok, false);
  assert.equal(validateUploadSet(five.slice(0, 4), "journal").ok, true);
});
