import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** The subset of Cloudflare D1 used by the API, backed by in-memory SQLite and schema.sql. */
export function createD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync("schema.sql", "utf8"));

  const statement = (sql, values = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => {
      db.prepare(sql).run(...values);
      return { success: true };
    },
    all: async () => ({ success: true, results: db.prepare(sql).all(...values) }),
    first: async () => db.prepare(sql).get(...values) ?? null,
    execute: () => (/^\s*select/i.test(sql)
      ? { success: true, results: db.prepare(sql).all(...values) }
      : (db.prepare(sql).run(...values), { success: true, results: [] })),
  });

  return {
    raw: db,
    prepare: sql => statement(sql),
    batch: async statements => {
      db.exec("BEGIN");
      try {
        const results = statements.map(item => item.execute());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
