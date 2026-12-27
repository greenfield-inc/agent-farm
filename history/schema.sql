-- Everything points at a person by this id, never at the account they sign in with. No email address is kept anywhere.
CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login text NOT NULL,
  name text
);
-- What a person signs in with, by the provider's permanent number: a login can be renamed and taken by someone else.
CREATE TABLE accounts (
  provider text NOT NULL,
  id text NOT NULL,
  person uuid NOT NULL REFERENCES people,
  PRIMARY KEY (provider, id)
);
-- The key is made here once and stands in addresses and on people's computers. Only the name can change.
CREATE TABLE organizations (
  key text PRIMARY KEY DEFAULT 'w-' || gen_random_uuid(),
  name text NOT NULL
);
CREATE TABLE members (
  organization text NOT NULL REFERENCES organizations,
  person uuid NOT NULL REFERENCES people,
  admin boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization, person)
);
CREATE TABLE sign_ins (
  token_hash text PRIMARY KEY,
  person uuid NOT NULL REFERENCES people,
  expires_at timestamptz NOT NULL
);

-- Everything is searched as plain words, so "pay.test.ts" is found inside "checkout/pay.test.ts". One character
-- replaces one, so a place in the plain text is the same place in the original.
CREATE FUNCTION plain(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN translate(value, '!"#$%&()*+,-./:;<=>?@[\]^_`{|}~', repeat(' ', 31));
CREATE FUNCTION words(value text) RETURNS tsvector LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN to_tsvector('pg_catalog.english', plain(value));

-- Members can see "id"; "key" names the folder of stored files. No number here is shared between organizations
-- and shown, since one that counts up would tell how much the others save.
CREATE TABLE sessions (
  key uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization text NOT NULL REFERENCES organizations,
  id text NOT NULL,
  owner uuid NOT NULL REFERENCES people,
  name text NOT NULL,
  computer text NOT NULL,
  agent text NOT NULL,
  model text,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (words(name)) STORED,
  UNIQUE (organization, id)
);
CREATE INDEX ON sessions (organization, started_at, id);
CREATE INDEX ON sessions USING gin (search);
-- Only the id and the owner are kept: a computer still sending doesn't bring a deleted Session back, and only its
-- owner can save it again.
CREATE TABLE deleted_sessions (
  organization text NOT NULL REFERENCES organizations,
  id text NOT NULL,
  owner uuid NOT NULL REFERENCES people,
  PRIMARY KEY (organization, id)
);
CREATE TABLE conversations (
  key bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  id text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  agent text NOT NULL,
  model text,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  -- The numbers of the first message saved and of the next one expected; both empty before the first.
  first integer,
  next integer,
  UNIQUE (session, id)
);
CREATE TABLE messages (
  conversation bigint NOT NULL REFERENCES conversations ON DELETE CASCADE,
  number integer NOT NULL,
  role text NOT NULL,
  at timestamptz NOT NULL,
  text text NOT NULL,
  search tsvector GENERATED ALWAYS AS (words(text)) STORED,
  PRIMARY KEY (conversation, number)
);
CREATE INDEX ON messages USING gin (search);
CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  path text NOT NULL,
  size integer NOT NULL,
  -- Empty while a newer copy is being stored: until that has worked, no copy counts as already saved.
  sha256 text NOT NULL,
  -- The start of the file, for search. Empty when it isn't text.
  text text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (words(path || ' ' || text)) STORED,
  UNIQUE (session, path)
);
CREATE INDEX ON files USING gin (search);
-- Raw records: append-only streams, stored as one file per piece sent.
CREATE TABLE records (
  session uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  stream text NOT NULL,
  start bigint NOT NULL,
  size integer NOT NULL,
  PRIMARY KEY (session, stream, start)
);
