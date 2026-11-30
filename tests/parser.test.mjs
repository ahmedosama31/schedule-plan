import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { load } from "./helpers/load.mjs";

const { parseRawCourseData } = await load("lib/parser.ts");
const row = (code, day, from, to, type = "Lecture_") =>
  ["1", `__${code}__`, "Name", "1", type, day, from, to, "0_", "0", "0", "___Opened___", "Room 1"].join("\t");

test("admin imports use the same ids and times as the Python importer", () => {
  const [course] = parseRawCourseData(row("EECS306", "Monday", "2:00_", "3:50___"));
  const [section] = course.sections;
  assert.equal(section.id, "EECS306-lec-1");
  assert.deepEqual(section.legacyIds, ["EECS306-Lecture-1-Monday-14:00-15:50"]);
  assert.deepEqual(section.sessions, [{
    day: "Monday", startHour: 14, endHour: 15 + 50 / 60, startString: "14:00", endString: "15:50", location: "Room 1",
  }]);
});

test("half-hour starts are preserved", () => {
  const [course] = parseRawCourseData(row("AAA101", "Sunday", "10:30_", "1:20_"));
  assert.equal(course.sections[0].sessions[0].startHour, 10.5);
  assert.equal(course.sections[0].sessions[0].endString, "13:20");
});

test("rows with an unknown day or bad time are skipped, not moved to Sunday", () => {
  assert.deepEqual(parseRawCourseData(row("AAA101", "Friday", "9:00_", "10:50_")), []);
  assert.deepEqual(parseRawCourseData(row("AAA101", "Sunday", "soon", "later")), []);
});

test("the portal sample matches the checked-in Fall catalog ids", async () => {
  const raw = await fs.readFile("tests/fixtures/portal-sample.tsv", "utf8");
  const parsed = parseRawCourseData(raw);
  const catalog = JSON.parse(await fs.readFile("data/semesters/fall-2026-27.json", "utf8"));
  const known = new Set(catalog.flatMap(course => course.sections.flatMap(section => [section.id, ...section.legacyIds])));
  const sections = parsed.flatMap(course => course.sections);
  assert.ok(sections.length > 50);
  assert.ok(sections.filter(section => known.has(section.id)).length / sections.length > 0.8);
});
