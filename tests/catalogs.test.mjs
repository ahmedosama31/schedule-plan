import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { load } from "./helpers/load.mjs";

const { validateCatalog } = await load("server/validation.ts");

// The upload API must never reject a catalog produced by the importer.
for (const semester of ["spring-2027", "fall-2026-27", "summer-2026"]) {
  test(`the checked-in ${semester} catalog passes upload validation`, async () => {
    const catalog = JSON.parse(await fs.readFile(`data/semesters/${semester}.json`, "utf8"));
    assert.equal(validateCatalog(catalog), null);
  });
}
