-- What each user wrote in the cloud library each UTC day, so one account
-- cannot use up the free daily writes of the whole project. Written with
-- every upload; the daily cleanup removes the days before today, so it holds
-- at most two days, and it is not in the backups.
-- The day goes first in the key: the cleanup needs no other index.
CREATE TABLE sync_usage (
  day INTEGER NOT NULL,
  uid TEXT NOT NULL CHECK (length(uid) BETWEEN 1 AND 128),
  items INTEGER NOT NULL CHECK (items >= 0),
  chars INTEGER NOT NULL CHECK (chars >= 0),
  PRIMARY KEY (day, uid)
) STRICT, WITHOUT ROWID;
