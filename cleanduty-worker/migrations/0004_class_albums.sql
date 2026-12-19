-- Daily posts use YYYY-MM-DD. A class album uses YYYY-MM, sharing the same
-- per-period class selection, version, likes and comments as a daily post.
ALTER TABLE posts ADD COLUMN gallery TEXT;

-- Unpublished uploads belong to one account and are never publicly readable.
-- Publish all of a post's images in one D1 transaction after the last upload.
CREATE TABLE album_media (
  photo TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  created INTEGER NOT NULL,
  bytes TEXT,
  month TEXT,
  class INTEGER,
  FOREIGN KEY(month, class) REFERENCES posts(day, class),
  CHECK ((month IS NULL AND class IS NULL AND bytes IS NOT NULL)
      OR (month IS NOT NULL AND class IS NOT NULL AND bytes IS NULL))
);
CREATE INDEX media_owner ON album_media(actor, created);
CREATE INDEX media_class ON album_media(month, class);

CREATE TRIGGER publish_album_photo AFTER UPDATE OF month ON album_media
WHEN OLD.month IS NULL AND NEW.month IS NOT NULL BEGIN
  INSERT INTO photo_queue(photo, bytes) VALUES(NEW.photo, OLD.bytes);
END;

-- Changing an album cover may only reorder the photos.
DROP TRIGGER retire_photo;
CREATE TRIGGER retire_photo AFTER UPDATE OF photo ON posts
WHEN OLD.gallery IS NULL AND OLD.photo <> NEW.photo BEGIN
  INSERT INTO photo_queue(photo, bytes, copied) VALUES(OLD.photo, NULL, unixepoch()*1000)
  ON CONFLICT(photo) DO UPDATE SET bytes=NULL, copied=excluded.copied;
END;
CREATE TRIGGER retire_album_photos AFTER UPDATE OF gallery ON posts
WHEN OLD.gallery IS NOT NULL BEGIN
  DELETE FROM album_media WHERE month=OLD.day AND class=OLD.class
    AND photo NOT IN (SELECT json_extract(value,'$.photo') FROM json_each(NEW.gallery));
END;
CREATE TRIGGER retire_album_photo AFTER DELETE ON album_media
WHEN OLD.month IS NOT NULL BEGIN
  INSERT INTO photo_queue(photo, bytes, copied) VALUES(OLD.photo, NULL, unixepoch()*1000)
  ON CONFLICT(photo) DO UPDATE SET bytes=NULL, copied=excluded.copied;
END;
