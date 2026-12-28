/** The published pages a workspace's host knows of, in D1: title and description only. */
export class PublishedPagesStore {
  constructor(db) {
    this.db = db;
  }

  /** `{title, description, workspace}` for an active workspace's published page, or null. */
  async shown(slug, path) {
    return this.db
      .prepare(
        `SELECT p.title AS title, p.description AS description, t.display_name AS workspace
           FROM published_pages p JOIN tenants t ON t.tenant_id = p.tenant_id
          WHERE t.slug = ? AND t.status = 'active' AND p.path = ?`,
      )
      .bind(slug, path)
      .first();
  }

  async releaseAt(tenantId, path) {
    const row = await this.db.prepare("SELECT release_id FROM published_pages WHERE tenant_id = ? AND path = ?").bind(tenantId, path).first();
    return row?.release_id ?? null;
  }

  async put(tenantId, path, { release_id, title, description }, now) {
    await this.db
      .prepare(
        `INSERT INTO published_pages (tenant_id, path, release_id, title, description, since) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (tenant_id, path) DO UPDATE SET release_id = excluded.release_id, title = excluded.title,
           description = excluded.description, since = excluded.since`,
      )
      .bind(tenantId, path, release_id, title, description, now)
      .run();
  }

  async remove(tenantId, path) {
    await this.db.prepare("DELETE FROM published_pages WHERE tenant_id = ? AND path = ?").bind(tenantId, path).run();
  }
}
