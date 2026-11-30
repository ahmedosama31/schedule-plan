import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";
import { course } from "./helpers/fixtures.mjs";

const { getConflictAlternatives } = await load("utils.ts");

const conflict = (course1, section1Type, course2, section2Type) =>
  ({ course1, section1Type, course2, section2Type, day: "Monday", time: "09:00-10:00" });

const busy = course("BUSY", [["lec-1", { day: "Monday", start: 9 }]]);

test("lab conflicts get suggestions", () => {
  const lab = course("LAB", [
    ["lab-1", { type: "Laboratory", day: "Monday", start: 9 }],
    ["lab-2", { type: "Laboratory", group: "2", day: "Tuesday", start: 9 }],
  ]);
  const selections = [{ course: lab, selectedLabId: "LAB-lab-1" }, { course: busy, selectedLectureId: "BUSY-lec-1" }];
  const result = getConflictAlternatives(conflict("LAB", "Laboratory", "BUSY", "Lecture"), selections, [lab, busy]);
  assert.deepEqual(result.map(item => item.action.newSectionId), ["LAB-lab-2"]);
});

test("a suggestion never collides with the same course's own tutorial", () => {
  const mixed = course("MIX", [
    ["lec-1", { day: "Monday", start: 9 }],
    ["lec-2", { group: "2", day: "Tuesday", start: 9 }],
    ["lec-3", { group: "3", day: "Wednesday", start: 9 }],
    ["tut-1", { type: "Tutorial", day: "Tuesday", start: 9 }],
  ]);
  const selections = [
    { course: mixed, selectedLectureId: "MIX-lec-1", selectedTutorialId: "MIX-tut-1" },
    { course: busy, selectedLectureId: "BUSY-lec-1" },
  ];
  const result = getConflictAlternatives(conflict("MIX", "Lecture", "BUSY", "Lecture"), selections, [mixed, busy]);
  assert.deepEqual(result.map(item => item.action.newSectionId), ["MIX-lec-3"]);
});

test("the second course is offered when the first cannot move", () => {
  const movable = course("MOVE", [
    ["lec-1", { day: "Monday", start: 9 }],
    ["lec-2", { group: "2", day: "Thursday", start: 9 }],
  ]);
  const selections = [{ course: busy, selectedLectureId: "BUSY-lec-1" }, { course: movable, selectedLectureId: "MOVE-lec-1" }];
  const result = getConflictAlternatives(conflict("BUSY", "Lecture", "MOVE", "Lecture"), selections, [busy, movable]);
  assert.deepEqual(result.map(item => item.courseCode), ["MOVE"]);
});

test("locked sections are not suggested for a move", () => {
  const movable = course("MOVE", [
    ["lec-1", { day: "Monday", start: 9 }],
    ["lec-2", { group: "2", day: "Thursday", start: 9 }],
  ]);
  const selections = [
    { course: movable, selectedLectureId: "MOVE-lec-1", lockedLecture: true },
    { course: busy, selectedLectureId: "BUSY-lec-1" },
  ];
  assert.deepEqual(getConflictAlternatives(conflict("MOVE", "Lecture", "BUSY", "Lecture"), selections, [movable, busy]), []);
});
