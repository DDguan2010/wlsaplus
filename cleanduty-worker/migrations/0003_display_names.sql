CREATE TABLE session_names (
  token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
  display_name TEXT NOT NULL
);
ALTER TABLE comments ADD COLUMN author_name TEXT;
