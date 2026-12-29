/**
 * A workspace's published pages in its object's SQLite: per mount (a node's address, `/` for the
 * workspace's own) the release that is up, its files, and which address answers with which. A
 * release replaces the one before it in one transaction, and only what is up is held here:
 * earlier releases stay with the workspace server.
 *
 * All of it is one workspace's, `owner`: a page of another one under the same name replaces
 * everything here, and what is asked in another's name finds nothing. Nothing answers while the
 * owner is held back.
 */
const PAGES = ["live", "files", "answers"];
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS owner (one INTEGER PRIMARY KEY CHECK (one = 1), tenant_id TEXT NOT NULL, answering INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS live (mount TEXT PRIMARY KEY, release_id TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS files (mount TEXT NOT NULL, n INTEGER NOT NULL, media_type TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (mount, n))",
  "CREATE TABLE IF NOT EXISTS answers (address TEXT PRIMARY KEY, mount TEXT NOT NULL, n INTEGER NOT NULL)",
];

export class SiteStore {
  constructor(storage) {
    this.storage = storage;
    this.sql = storage.sql;
    for (const statement of SCHEMA) this.sql.exec(statement);
  }

  /** `{mediaType, text, release, n}` for an address, or null: for one it does not know, and for each while held back. */
  at(address) {
    const found = this.sql.exec(
      `SELECT f.media_type AS mediaType, f.text AS text, l.release_id AS release, f.n AS n
         FROM answers a JOIN files f ON f.mount = a.mount AND f.n = a.n JOIN live l ON l.mount = a.mount JOIN owner o ON o.answering = 1
        WHERE a.address = ?`,
      address,
    );
    return [...found][0] ?? null;
  }

  place(tenantId, mount, { release_id, files, answers }) {
    this.storage.transactionSync(() => {
      if (!this.#isOwner(tenantId)) {
        this.#clearAll();
        this.sql.exec("INSERT INTO owner (one, tenant_id, answering) VALUES (1, ?, 1)", tenantId);
      }
      this.#clear(mount);
      this.sql.exec("INSERT INTO live (mount, release_id) VALUES (?, ?)", mount, release_id);
      files.forEach((file, n) => this.sql.exec("INSERT INTO files (mount, n, media_type, text) VALUES (?, ?, ?, ?)", mount, n, file.media_type, file.text));
      for (const { address, file } of answers) this.sql.exec("INSERT INTO answers (address, mount, n) VALUES (?, ?, ?)", address, mount, file);
    });
  }

  /** The release this workspace has at `mount`, or null; the same while it is held back. */
  live(tenantId, mount) {
    if (!this.#isOwner(tenantId)) return null;
    return [...this.sql.exec("SELECT release_id FROM live WHERE mount = ?", mount)][0]?.release_id ?? null;
  }

  remove(tenantId, mount) {
    this.storage.transactionSync(() => {
      if (this.#isOwner(tenantId)) this.#clear(mount);
    });
  }

  setAnswering(tenantId, answering) {
    this.sql.exec("UPDATE owner SET answering = ? WHERE tenant_id = ?", answering ? 1 : 0, tenantId);
  }

  forget(tenantId) {
    this.storage.transactionSync(() => {
      if (this.#isOwner(tenantId)) this.#clearAll();
    });
  }

  #isOwner(tenantId) {
    return [...this.sql.exec("SELECT 1 FROM owner WHERE tenant_id = ?", tenantId)].length === 1;
  }

  #clearAll() {
    for (const table of [...PAGES, "owner"]) this.sql.exec(`DELETE FROM ${table}`);
  }

  #clear(mount) {
    for (const table of PAGES) this.sql.exec(`DELETE FROM ${table} WHERE mount = ?`, mount);
  }
}
