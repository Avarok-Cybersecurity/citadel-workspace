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
