-- What a workspace's own host says about the page it has published (control/publishing): that there
-- is one, its title and its description, for the shell that frames it. The page itself is never
-- here: it is held on the published pages' own domain (publish-worker). `path` is the node's
-- address, '/' for the workspace's own. Additive.
CREATE TABLE published_pages (
  tenant_id   TEXT NOT NULL,
  path        TEXT NOT NULL,
  release_id  TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  since       INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, path)
);

-- Where a workspace's published pages are held: under its name, on that other domain, which cannot
-- read this registry. `answering` is what it was last told (control/publishing/standing.mjs): 1 to
-- show them, 0 while the workspace is suspended. A row outlives its workspace until the pages are
-- gone there too; that is why the name is here and not looked up.
CREATE TABLE published_sites (
  tenant_id TEXT PRIMARY KEY,
  slug      TEXT NOT NULL,
  answering INTEGER NOT NULL
);
