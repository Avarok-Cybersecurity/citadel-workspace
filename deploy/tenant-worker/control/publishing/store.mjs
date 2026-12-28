/**
 * The published pages a workspace's host knows of, in D1: title and description only. And, per
 * workspace, the site its pages are in: the name it is under and whether it was last told to answer.
 */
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

  /**
   * Notes where a workspace's pages are about to be, before any is put there, so a page is never up
   * where nobody would look for it. An active workspace only: any other is an error.
   */
  async openSite(tenantId) {
    const active = await this.db.prepare("SELECT 1 AS yes FROM tenants WHERE tenant_id = ? AND status = 'active'").bind(tenantId).first();
    if (active === null) throw new Error("this workspace is not active; nothing of it is published");
    await this.db
      .prepare("INSERT INTO published_sites (tenant_id, slug, answering) SELECT tenant_id, slug, 1 FROM tenants WHERE tenant_id = ? ON CONFLICT (tenant_id) DO NOTHING")
      .bind(tenantId)
      .run();
  }

  /** `{tenant_id, slug, status}` of each site that does not stand as its workspace does; `status` null for a workspace that is gone. */
  async unsettledSites() {
    const found = await this.db
      .prepare(
        `SELECT s.tenant_id AS tenant_id, s.slug AS slug, t.status AS status
           FROM published_sites s LEFT JOIN tenants t ON t.tenant_id = s.tenant_id
          WHERE t.tenant_id IS NULL OR s.answering != (t.status = 'active')`,
      )
      .all();
    return found.results;
  }

  async setAnswering(tenantId, answering) {
    await this.db.prepare("UPDATE published_sites SET answering = ? WHERE tenant_id = ?").bind(answering ? 1 : 0, tenantId).run();
  }

  /** Everything here of a workspace that is gone. */
  async forget(tenantId) {
    await this.db.batch(["published_pages", "published_sites"].map((table) => this.db.prepare(`DELETE FROM ${table} WHERE tenant_id = ?`).bind(tenantId)));
  }

  async remove(tenantId, path) {
    await this.db.prepare("DELETE FROM published_pages WHERE tenant_id = ? AND path = ?").bind(tenantId, path).run();
  }
}
