CREATE TABLE IF NOT EXISTS editorial_stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  slug TEXT NOT NULL UNIQUE,
  summary TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL,
  source_count INTEGER NOT NULL DEFAULT 0,
  source_refs TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published','archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_editorial_stories_published
  ON editorial_stories(status, published_at DESC);
