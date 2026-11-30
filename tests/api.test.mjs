import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";
import { createD1 } from "./helpers/d1.mjs";
import { course } from "./helpers/fixtures.mjs";

const schedules = await load("functions/api/schedules.ts");
const matched = await load("functions/api/matched-schedules.ts");
const stats = await load("functions/api/stats.ts");
const courses = await load("functions/api/courses.ts");
const semesters = await load("functions/api/semesters.ts");

const setup = () => ({ DB: createD1(), ADMIN_PASSWORD: "test-only-password" });
const call = async (handler, env, path, init) => {
  const response = await handler({ request: new Request(`https://example.test${path}`, init), env });
  return { status: response.status, body: await response.json() };
};
const post = (body, headers = {}) => ({ method: "POST", headers, body: JSON.stringify(body) });
const save = (env, body) => call(schedules.onRequestPost, env, "/api/schedules", post(body));
const picks = JSON.stringify([{ courseCode: "CS1", selectedLectureId: "CS1-lec-1" }]);

test("a schedule saves, loads, lists, and deletes", async () => {
  const env = setup();
  assert.equal((await save(env, { student_id: " 42 ", schedule_json: picks })).status, 200);
  const loaded = await call(schedules.onRequestGet, env, "/api/schedules?student_id=%2042%20");
  assert.equal(loaded.body.schedule_json, picks);
  assert.equal(loaded.body.schedule_name, "fall26-27");
  const listed = await call(schedules.onRequestGet, env, "/api/schedules?student_id=42&list_all=true");
  assert.equal(listed.body.schedules.length, 1);
  await call(schedules.onRequestDelete, env, "/api/schedules?student_id=42", { method: "DELETE" });
  assert.equal((await call(schedules.onRequestGet, env, "/api/schedules?student_id=42")).body.exists, false);
});

test("malformed or oversized schedules are rejected", async () => {
  const env = setup();
  const bad = [
    { student_id: "42", schedule_json: "{}" },
    { student_id: "42", schedule_json: "[1]" },
    { student_id: "42", schedule_json: JSON.stringify([{ courseCode: "x".repeat(60_000) }]) },
    { student_id: "4".repeat(65), schedule_json: picks },
    { student_id: "42", schedule_json: picks, schedule_name: "n".repeat(101) },
    { student_id: 42, schedule_json: picks },
  ];
  for (const body of bad) assert.equal((await save(env, body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS count FROM schedules").get().count, 0);
});

test("matched schedules are validated the same way", async () => {
  const env = setup();
  const entry = id => ({ student_id: id, target_schedule_name: "match", schedule_json: picks });
  const ok = await call(matched.onRequestPost, env, "/api/matched-schedules", post({ schedules: [entry("1"), entry("2")] }));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.schedules.length, 2);
  assert.ok(ok.body.schedules.every(item => item.updated_at));
  const bad = await call(matched.onRequestPost, env, "/api/matched-schedules",
    post({ schedules: [entry("1"), { ...entry("2"), schedule_json: "[null]" }] }));
  assert.equal(bad.status, 400);
});

test("empty statistics keep the array shape the dashboard expects", async () => {
  const { body } = await call(stats.onRequestGet, setup(), "/api/stats");
  assert.deepEqual(body, { totalSchedules: 0, courseStats: [], sectionStats: [] });
});

test("section statistics count students, not saved copies", async () => {
  const env = setup();
  await save(env, { student_id: "1", schedule_json: picks, schedule_name: "a" });
  await save(env, { student_id: "1", schedule_json: picks, schedule_name: "b" });
  const { body } = await call(stats.onRequestGet, env, "/api/stats");
  assert.equal(body.totalSchedules, 2);
  assert.equal(body.sectionStats[0].count, 1);
});

const publish = (env, parsed, extra = {}) => call(courses.onRequestPost, env, "/api/courses",
  post({ semester_id: "test-2027", semester_label: "Test", parsed_json: parsed, ...extra }, { Authorization: "Bearer test-only-password" }));

test("a catalog that would crash the planner is refused", async () => {
  const env = setup();
  const good = course("CS1", [["lec-1", {}]]);
  for (const bad of [
    [{ code: "CS1", sections: "none" }],
    [{ ...good, name: undefined }],
    [{ ...good, sections: [{ id: "x", type: "Lecture" }] }],
    [{ ...good, sections: [{ ...good.sections[0], sessions: [{ day: "Friday", startHour: 9, endHour: 10 }] }] }],
  ]) {
    assert.equal((await publish(env, bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await publish(env, [good])).status, 200);
  assert.equal((await publish(env, "not json")).status, 400);
});

test("semester list has one row per semester with the newest label", async () => {
  const env = setup();
  const good = [course("CS1", [["lec-1", {}]])];
  await publish(env, good);
  await publish(env, good, { semester_label: "Renamed" });
  const { body } = await call(semesters.onRequestGet, env, "/api/semesters");
  assert.equal(body.semesters.length, 1);
  assert.equal(body.semesters[0].semester_label, "Renamed");
  assert.equal(body.semesters[0].latest_revision, 2);
});
