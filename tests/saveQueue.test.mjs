import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { load } from "./helpers/load.mjs";

const { createSaveQueue } = await load("lib/saveQueue.ts");
const job = (scheduleJson, scheduleName = "plan") => ({ studentId: "1", scheduleName, scheduleJson, source: "autosave" });
const options = { debounceMs: 5, retryDelayMs: 5 };

test("rapid edits are written once, with the latest data", async () => {
  const written = [];
  const queue = createSaveQueue(async item => { written.push(item.scheduleJson); return { success: true }; }, options);
  queue.enqueue(job("a"));
  queue.enqueue(job("b"));
  await queue.enqueue(job("c"));
  assert.deepEqual(written, ["c"]);
  assert.equal(queue.hasUnsaved(), false);
});

test("writes never overlap, so older data cannot land last", async () => {
  const log = [];
  let active = 0;
  const queue = createSaveQueue(async item => {
    assert.equal(++active, 1);
    await sleep(item.scheduleJson === "old" ? 20 : 1);
    log.push(item.scheduleJson);
    active--;
    return { success: true };
  }, options);
  const first = queue.enqueue(job("old"), { immediate: true });
  const second = queue.enqueue(job("new"), { immediate: true });
  await Promise.all([first, second]);
  assert.deepEqual(log, ["old", "new"]);
});

test("a retry sends the newest data, never the stale copy", async () => {
  const attempts = [];
  let queue;
  queue = createSaveQueue(async item => {
    attempts.push(item.scheduleJson);
    if (attempts.length === 1) {
      queue.enqueue(job("new"));
      return { success: false, message: "offline" };
    }
    return { success: true };
  }, options);
  await queue.enqueue(job("old"), { immediate: true });
  await queue.flush();
  assert.deepEqual(attempts, ["old", "new"]);
});

test("a save that keeps failing stays unsaved and is retried by flush", async () => {
  let online = false;
  const events = [];
  const queue = createSaveQueue(async () => ({ success: online, message: "offline" }), options);
  queue.subscribe(event => events.push(event.type));
  const result = await queue.enqueue(job("a"), { immediate: true });
  assert.equal(result.success, false);
  assert.equal(queue.hasUnsaved(), true);
  assert.equal(events.at(-1), "failed");
  online = true;
  await queue.flush();
  assert.equal(queue.hasUnsaved(), false);
  assert.equal(events.at(-1), "saved");
});

test("a thrown error is treated as a failed save", async () => {
  const queue = createSaveQueue(async () => { throw new Error("boom"); }, options);
  const result = await queue.enqueue(job("a"), { immediate: true });
  assert.equal(result.success, false);
});

test("different schedules are all written", async () => {
  const written = [];
  const queue = createSaveQueue(async item => { written.push(item.scheduleName); return { success: true }; }, options);
  queue.enqueue(job("a", "one"));
  queue.enqueue(job("b", "two"));
  await queue.flush();
  assert.deepEqual(written.sort(), ["one", "two"]);
});

test("discard stops a pending save from recreating a deleted schedule", async () => {
  const written = [];
  const queue = createSaveQueue(async item => { written.push(item); return { success: true }; }, options);
  const pending = queue.enqueue(job("a"));
  await queue.discard("1", "plan");
  await sleep(15);
  assert.deepEqual(written, []);
  assert.equal((await pending).success, false);
  assert.equal(queue.hasUnsaved(), false);
});
