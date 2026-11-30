import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";
import { course } from "./helpers/fixtures.mjs";

const { serializeSchedule, parseSchedule } = await load("lib/scheduleSerialization.ts");
const catalog = [course("CS1", [["lec-1", {}], ["tut-1", { type: "Tutorial" }]])];

test("selections and locks round-trip", () => {
  const selections = [{ course: catalog[0], selectedLectureId: "CS1-lec-1", lockedLecture: true }];
  const [restored] = parseSchedule(serializeSchedule(selections), catalog);
  assert.equal(restored.selectedLectureId, "CS1-lec-1");
  assert.equal(restored.lockedLecture, true);
});

test("locks can be left out of a saved copy", () => {
  const json = serializeSchedule([{ course: catalog[0], lockedLecture: true }], { includeLocks: false });
  assert.ok(!json.includes("locked"));
});

test("legacy ids are upgraded and unknown courses dropped", () => {
  const json = JSON.stringify([
    { courseCode: "CS1", selectedTutorialId: "legacy-CS1-tut-1" },
    { courseCode: "GONE" },
  ]);
  const restored = parseSchedule(json, catalog);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].selectedTutorialId, "CS1-tut-1");
});

test("corrupt rows never throw", () => {
  for (const json of ["", "nope", "{}", "null", "[null]", "[1]"]) {
    assert.deepEqual(parseSchedule(json, catalog), []);
  }
});
