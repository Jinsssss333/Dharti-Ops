CREATE TABLE users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  login text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('OWNER','DESK_MANAGER','FIELD_OPERATOR','STORE_MECHANIC')),
  operator_id integer UNIQUE REFERENCES operators,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role='FIELD_OPERATOR') = (operator_id IS NOT NULL))
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
ALTER TABLE media ADD COLUMN uploaded_by integer REFERENCES users;
