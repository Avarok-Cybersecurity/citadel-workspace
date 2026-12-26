/**
 * Expand/contract: a statement that takes something away from the previous code is a finding
 * unless the comment directly above it is a `-- contract:` annotation with a reason.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrationFindings, statements } from "../migrations.mjs";

const find = (text) => migrationFindings([{ name: "0013_x.sql", text }]);
const reasons = (text) => find(text).map((f) => f.reason).join("\n");

test("adding tables, columns with defaults, nullable columns and indexes is expansion", () => {
  assert.deepEqual(find(`CREATE TABLE t (id TEXT PRIMARY KEY);
ALTER TABLE t ADD COLUMN n INTEGER NOT NULL DEFAULT 0;
ALTER TABLE t ADD COLUMN note TEXT;
CREATE INDEX t_n ON t (n);
DROP INDEX old_index;`), []);
});

test("dropping a table, view or trigger is a contraction", () => {
  assert.match(reasons("DROP TABLE tenants;"), /drops a table/);
  assert.match(reasons("drop   view\n  v;"), /drops a view/);
  assert.match(reasons("DROP TRIGGER IF EXISTS tr;"), /drops a trigger/);
});

test("dropping or renaming a column or table is a contraction", () => {
  assert.match(reasons("ALTER TABLE tenants DROP COLUMN legacy;"), /drops a column/);
  assert.match(reasons("ALTER TABLE tenants RENAME COLUMN a TO b;"), /renames/);
  assert.match(reasons("ALTER TABLE tenants RENAME TO accounts;"), /renames/);
});

test("a NOT NULL column with no default breaks the previous code's inserts", () => {
  assert.match(reasons("ALTER TABLE tenants ADD COLUMN plan TEXT NOT NULL;"), /NOT NULL column with no default/);
});

test("an annotation directly above the statement allows it; one elsewhere does not", () => {
  assert.deepEqual(find("-- contract: nothing reads legacy since 0.9\nALTER TABLE t DROP COLUMN legacy;"), []);
  assert.equal(find("-- contract: nothing reads legacy\nCREATE TABLE a (x);\nALTER TABLE t DROP COLUMN legacy;").length, 1);
  assert.equal(find("ALTER TABLE t DROP COLUMN legacy -- contract: too late\n;").length, 1);
  assert.equal(find("-- contract:\nDROP TABLE t;").length, 1, "an annotation gives a reason");
});

test("a commented-out or quoted contraction is not one", () => {
  assert.deepEqual(find("-- DROP TABLE tenants;\n/* DROP TABLE x; */\nINSERT INTO log VALUES ('DROP TABLE tenants; it''s fine');"), []);
});

test("findings name the file and the statement's first line", () => {
  const [f] = find("CREATE TABLE a (x);\n\n  -- why\nDROP TABLE b;");
  assert.deepEqual([f.file, f.line, f.statement], ["0013_x.sql", 4, "DROP TABLE b"]);
});

test("an unterminated string or comment fails rather than hiding what follows it", () => {
  assert.throws(() => statements("INSERT INTO t VALUES ('x);\nDROP TABLE t;"), /unterminated string/);
  assert.throws(() => statements("/* DROP TABLE t;"), /unterminated/);
});
