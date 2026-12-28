/**
 * A workspace's published pages in its object's SQLite: per mount (a node's address, `/` for the
 * workspace's own) the release that is up, its files, and which address answers with which. A
 * release replaces the one before it in one transaction, and only what is up is held here:
 * earlier releases stay with the workspace server.
 */
const SCHEMA = [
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

  /** `{mediaType, text, release, n}` for an address, or null. */
  at(address) {
    const found = this.sql.exec(
      `SELECT f.media_type AS mediaType, f.text AS text, l.release_id AS release, f.n AS n
         FROM answers a JOIN files f ON f.mount = a.mount AND f.n = a.n JOIN live l ON l.mount = a.mount
        WHERE a.address = ?`,
      address,
    );
    return [...found][0] ?? null;
  }

  place(mount, { release_id, files, answers }) {
    this.storage.transactionSync(() => {
      this.#clear(mount);
      this.sql.exec("INSERT INTO live (mount, release_id) VALUES (?, ?)", mount, release_id);
      files.forEach((file, n) => this.sql.exec("INSERT INTO files (mount, n, media_type, text) VALUES (?, ?, ?, ?)", mount, n, file.media_type, file.text));
      for (const { address, file } of answers) this.sql.exec("INSERT INTO answers (address, mount, n) VALUES (?, ?, ?)", address, mount, file);
    });
  }

  /** The release up at `mount`, or null. */
  live(mount) {
    return [...this.sql.exec("SELECT release_id FROM live WHERE mount = ?", mount)][0]?.release_id ?? null;
  }

  remove(mount) {
    this.storage.transactionSync(() => this.#clear(mount));
  }

  #clear(mount) {
    for (const table of ["live", "files", "answers"]) this.sql.exec(`DELETE FROM ${table} WHERE mount = ?`, mount);
  }
}
