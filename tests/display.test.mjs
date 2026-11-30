import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";

const { tileEvents, formatTime, formatDuration } = await load("lib/scheduleDisplay.ts");

test("overlapping events never share screen space", () => {
  // A chain where each event only touches its neighbours.
  const events = [[8, 12], [9, 10], [9.5, 11], [10.5, 14], [11.5, 13], [12.5, 13.5], [15, 16]]
    .map(([start, end]) => ({ start, end }));
  const tiled = tileEvents(events);
  for (const a of tiled) {
    for (const b of tiled) {
      if (a === b || !(a.start < b.end && b.start < a.end)) continue;
      const [aLeft, aRight] = [a.column / a.totalColumns, (a.column + 1) / a.totalColumns];
      const [bLeft, bRight] = [b.column / b.totalColumns, (b.column + 1) / b.totalColumns];
      assert.ok(aRight <= bLeft + 1e-9 || bRight <= aLeft + 1e-9, `${a.start}-${a.end} covers ${b.start}-${b.end}`);
    }
  }
  assert.equal(tiled.find(item => item.start === 15).totalColumns, 1);
});

test("times and durations are formatted without 60-minute artefacts", () => {
  assert.equal(formatTime(15 + 50 / 60), "3:50 PM");
  assert.equal(formatTime(11.9999999), "12:00 PM");
  assert.equal(formatDuration(1.9999999), "2h");
  assert.equal(formatDuration(1.5), "1h 30m");
  assert.equal(formatDuration(0), "");
});
