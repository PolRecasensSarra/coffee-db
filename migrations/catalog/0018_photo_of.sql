-- After a merge: the coffee whose published photo this one took. The photo itself lives in coffee-db-assets. NULL = its own.
ALTER TABLE coffees ADD COLUMN front_photo_of TEXT;
ALTER TABLE coffees ADD COLUMN back_photo_of TEXT;
