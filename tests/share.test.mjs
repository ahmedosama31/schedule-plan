import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";
import { course } from "./helpers/fixtures.mjs";

const { encodeShare, decodeShare } = await load("lib/share.ts");

// "~" in a group name forces a "+" into the base64 payload.
const courses = ["A", "AB", "ABC"].map(code => course(`${code}~~~`, [["lec-1", {}]]));
const selections = courses.map(item => ({ course: item, selectedLectureId: `${item.code}-lec-1` }));

test("a share link survives being read back through URLSearchParams", () => {
  const url = new URL(`https://example.test/?share=${encodeShare(selections)}`);
  const decoded = decodeShare(url.searchParams.get("share"), courses);
  assert.deepEqual(decoded.map(item => item.selectedLectureId), selections.map(item => item.selectedLectureId));
});

test("old links with an unescaped + still open", () => {
  const raw = btoa(JSON.stringify(selections.map(item => ({ c: item.course.code, l: item.selectedLectureId }))));
  assert.ok(raw.includes("+"), "fixture must exercise the + character");
  const damaged = new URL(`https://example.test/?share=${raw}`).searchParams.get("share");
  assert.equal(decodeShare(damaged, courses).length, courses.length);
});

test("legacy section ids in a link resolve to current ids", () => {
  const raw = btoa(JSON.stringify([{ c: courses[0].code, l: `legacy-${courses[0].code}-lec-1` }]));
  assert.equal(decodeShare(raw, courses)[0].selectedLectureId, `${courses[0].code}-lec-1`);
});

test("garbage links are reported as invalid", () => {
  assert.equal(decodeShare("not-base64!!", courses), null);
  assert.equal(decodeShare(btoa("{}"), courses), null);
});
