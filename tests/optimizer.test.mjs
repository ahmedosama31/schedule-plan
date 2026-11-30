import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";
import { course } from "./helpers/fixtures.mjs";

const { enumerateScheduleOptions, optimizeSchedule, selectionsToChoices } = await load("optimizer.ts");
const prefs = { preferConsecutive: true, avoidDays: [] };

const manyGroups = (code, count, day, start) => course(code, Array.from({ length: count }, (_, index) =>
  [`lec-${index + 1}`, { group: String(index + 1), day, start }]));

test("the best schedule is found even when more valid schedules exist than are kept", () => {
  // Every combination is valid, but only the very last section of CS-A avoids a second day.
  const a = course("CSA", [
    ...Array.from({ length: 30 }, (_, i) => [`lec-${i}`, { day: "Monday", start: 9 }]),
    ["lec-best", { day: "Sunday", start: 11 }],
  ]);
  const b = course("CSB", [["lec-1", { day: "Sunday", start: 9, end: 11 }]]);
  const result = enumerateScheduleOptions([a, b], prefs, undefined, { maxValidSchedules: 5 });
  assert.equal(result.options[0].dayCount, 1);
  assert.equal(result.options.length, 5);
  assert.equal(result.limited, true);
});

test("early conflicts are pruned instead of exhausting the search budget", () => {
  // The first group of the first course clashes with the only second course.
  const first = course("AAA", [
    ["lec-1", { day: "Monday", start: 9 }],
    ["lec-2", { group: "2", day: "Tuesday", start: 9 }],
  ]);
  const second = course("BBB", [["lec-1", { day: "Monday", start: 9 }]]);
  const rest = [manyGroups("CCC", 12, "Wednesday", 9), manyGroups("DDD", 12, "Thursday", 9), manyGroups("EEE", 12, "Saturday", 9)];
  const result = enumerateScheduleOptions([first, second, ...rest], prefs, undefined, { maxCombinationsChecked: 1500 });
  assert.ok(result.options.length > 0);
});

test("turning off consecutive-class preference stops ranking by gaps", () => {
  const fixed = course("FIX", [["lec-1", { day: "Monday", start: 9, end: 12 }]]);
  const choice = course("PICK", [
    ["lec-near", { day: "Monday", start: 12, end: 14 }],
    ["lec-far", { group: "2", day: "Monday", start: 13, end: 15 }],
  ]);
  assert.equal(optimizeSchedule([fixed, choice], 1, prefs)[0].choices[1].lectureId, "PICK-lec-near");
  const relaxed = optimizeSchedule([fixed, choice], 1, { ...prefs, preferConsecutive: false });
  assert.equal(relaxed[0].choices[1].lectureId, "PICK-lec-far");
});

test("day flags name the real number of days", () => {
  const [option] = optimizeSchedule([course("ONE", [["lec-1", {}]])], 1);
  assert.ok(option.flags.includes("1 Day Only"), option.flags.join(", "));
});

test("an 8am class is never called a late morning", () => {
  const [option] = optimizeSchedule([course("EARLY", [["lec-1", { start: 8, end: 10 }]])], 1);
  assert.ok(!option.flags.includes("Late Mornings"), option.flags.join(", "));
});

test("a lock on a group that no longer exists does not erase the course", () => {
  const math = course("MTHS1", [["g1", { group: "1" }]], true);
  const [option] = optimizeSchedule([math], 1, prefs, [{ course: math, selectedMthsGroup: "9", lockedMthsGroup: true }]);
  assert.equal(option.choices[0].mthsGroup, "1");
  assert.equal(option.choices[0].sections.length, 1);
});

test("an MTHS course with no group selected has no sections", () => {
  const math = course("MTHS1", [["g1", { group: "1" }]], true);
  assert.deepEqual(selectionsToChoices([{ course: math }])[0].sections, []);
});
