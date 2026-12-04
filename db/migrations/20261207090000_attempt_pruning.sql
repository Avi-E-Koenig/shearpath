-- migrate:up

-- Sign-in throttling (#181) prunes attempts older than a day at each attempt, across usernames and
-- addresses: this index finds them without reading the whole table.
CREATE INDEX attempt_attempted_at_idx ON auth.attempt (attempted_at);

-- migrate:down

DROP INDEX auth.attempt_attempted_at_idx;
