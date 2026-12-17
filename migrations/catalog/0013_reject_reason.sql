-- Why the admin rejected a coffee (told to its author by email). Cleared when restored.
ALTER TABLE coffees ADD COLUMN reject_reason TEXT CHECK (length(reject_reason) <= 20);
ALTER TABLE coffees ADD COLUMN reject_note TEXT CHECK (length(reject_note) <= 200);
