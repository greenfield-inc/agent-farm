-- People are GitHub accounts, by GitHub's permanent number: a login can be renamed and taken by someone else.
CREATE TABLE people (
  github_id bigint PRIMARY KEY,
  login text NOT NULL,
  name text,
  admin boolean NOT NULL DEFAULT false
);
CREATE TABLE publishers (
  name text PRIMARY KEY,
  verified boolean NOT NULL DEFAULT false
);
CREATE TABLE members (
  publisher text NOT NULL REFERENCES publishers,
  person bigint NOT NULL REFERENCES people,
  PRIMARY KEY (publisher, person)
);
CREATE TABLE sign_ins (
  token_hash text PRIMARY KEY,
  person bigint NOT NULL REFERENCES people,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE TABLE profiles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  publisher text NOT NULL REFERENCES publishers,
  name text NOT NULL,
  featured boolean NOT NULL DEFAULT false,
  current_version text,
  UNIQUE (publisher, name)
);
-- Title and description belong to a version, so a waiting release can't change what people see.
CREATE TABLE versions (
  profile bigint NOT NULL REFERENCES profiles,
  number text NOT NULL,
  fingerprint text NOT NULL,
  size integer NOT NULL,
  files jsonb NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  notes text NOT NULL,
  powers jsonb NOT NULL,
  checks jsonb NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'live', 'pulled')),
  published_by bigint NOT NULL REFERENCES people,
  created_at timestamptz NOT NULL DEFAULT now(),
  live_at timestamptz,
  pulled_at timestamptz,
  pull_reason text,
  PRIMARY KEY (profile, number)
);
ALTER TABLE profiles ADD FOREIGN KEY (id, current_version) REFERENCES versions (profile, number);
CREATE TABLE installs (
  profile bigint NOT NULL REFERENCES profiles,
  day date NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (profile, day)
);
CREATE TABLE history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  person bigint REFERENCES people,
  action text NOT NULL,
  profile bigint NOT NULL REFERENCES profiles,
  version text NOT NULL,
  detail text
);

-- What is stored in a version never changes; only its status moves, and a pulled version stays pulled.
CREATE FUNCTION keep_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'versions are never deleted'; END IF;
  IF (to_jsonb(NEW) - '{status,live_at,pulled_at,pull_reason}'::text[]) <> (to_jsonb(OLD) - '{status,live_at,pulled_at,pull_reason}'::text[])
    OR OLD.status = 'pulled' OR (OLD.status = 'live' AND NEW.status = 'waiting')
  THEN RAISE EXCEPTION 'a published version cannot change'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_version BEFORE UPDATE OR DELETE ON versions FOR EACH ROW EXECUTE FUNCTION keep_version();
