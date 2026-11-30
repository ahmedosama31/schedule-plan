import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers/load.mjs";

const { toCsv } = await load("lib/csv.ts");

test("exported cells cannot run as spreadsheet formulas", () => {
  assert.equal(toCsv([{ id: '=HYPERLINK("x")', n: 2 }]), 'id,n\n"\'=HYPERLINK(""x"")","2"');
});
