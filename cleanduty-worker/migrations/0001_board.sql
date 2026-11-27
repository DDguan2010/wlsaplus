CREATE TABLE sessions (token TEXT PRIMARY KEY, actor TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE TABLE posts (
  day TEXT NOT NULL, class INTEGER NOT NULL CHECK(class BETWEEN 1 AND 4),
  photo TEXT NOT NULL UNIQUE, note TEXT NOT NULL, version INTEGER NOT NULL,
  editor TEXT NOT NULL, PRIMARY KEY(day,class)
);
CREATE TABLE duty_classes (day TEXT NOT NULL, actor TEXT NOT NULL, class INTEGER NOT NULL, PRIMARY KEY(day,actor));
CREATE TRIGGER class_on_create AFTER INSERT ON posts BEGIN
  INSERT OR IGNORE INTO duty_classes VALUES(NEW.day, NEW.editor, NEW.class);
END;
CREATE TRIGGER class_on_edit AFTER UPDATE ON posts BEGIN
  INSERT OR IGNORE INTO duty_classes VALUES(NEW.day, NEW.editor, NEW.class);
END;
CREATE TABLE likes (day TEXT, class INTEGER, actor TEXT, PRIMARY KEY(day,class,actor),
  FOREIGN KEY(day,class) REFERENCES posts(day,class));
CREATE TABLE comments (id INTEGER PRIMARY KEY, day TEXT NOT NULL, class INTEGER NOT NULL, actor TEXT NOT NULL,
  nonce TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(actor,nonce),
  FOREIGN KEY(day,class) REFERENCES posts(day,class));
CREATE INDEX comments_post ON comments(day,class,id);
CREATE INDEX comments_author_time ON comments(actor,created);
-- Retain a fresh copy until the new KV key has propagated, and retry failed KV writes.
CREATE TABLE photo_queue (photo TEXT PRIMARY KEY, bytes BLOB, copied INTEGER);
CREATE TRIGGER retire_photo AFTER UPDATE OF photo ON posts WHEN OLD.photo <> NEW.photo BEGIN
  INSERT INTO photo_queue(photo) VALUES(OLD.photo) ON CONFLICT(photo) DO UPDATE SET bytes=NULL,copied=NULL;
END;
