DROP TRIGGER retire_photo;
CREATE TRIGGER retire_photo AFTER UPDATE OF photo ON posts WHEN OLD.photo <> NEW.photo BEGIN
  INSERT INTO photo_queue(photo, bytes, copied) VALUES(OLD.photo, NULL, unixepoch()*1000)
  ON CONFLICT(photo) DO UPDATE SET bytes=NULL, copied=excluded.copied;
END;
