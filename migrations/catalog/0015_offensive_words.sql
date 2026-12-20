-- Automatic filter (card 5gjteBLj): what it found when the user sent or changed it, as a JSON list. NULL = nothing.
ALTER TABLE coffees ADD COLUMN offensive_words TEXT CHECK (length(offensive_words) <= 300);
ALTER TABLE suggestions ADD COLUMN offensive_words TEXT CHECK (length(offensive_words) <= 300);
