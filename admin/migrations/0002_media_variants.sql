-- Responsive WebP versions of uploaded images (400, 640, 960, 1280 px wide; only those narrower than the
-- original), made at upload like algomatryx.com. The website serves them at /assets/blog/<file>?w=<width>
-- and lists them in srcset (worker/site.js). One row each: a variant is far below D1's 2 MB row limit.
CREATE TABLE media_variants (
  media_id TEXT NOT NULL REFERENCES media (id) ON DELETE CASCADE,
  width    INTEGER NOT NULL,
  size     INTEGER NOT NULL,
  data     BLOB NOT NULL,
  PRIMARY KEY (media_id, width)
);
