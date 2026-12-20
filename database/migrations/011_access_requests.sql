CREATE TABLE access_requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','DECLINED')),
  reviewed_by integer REFERENCES users,
  reviewed_at timestamptz,
  granted_role text,
  CHECK (user_id <> reviewed_by),
  CHECK ((status='PENDING') = (reviewed_by IS NULL)),
  CHECK ((status='PENDING') = (reviewed_at IS NULL)),
  CHECK ((status='APPROVED') = (granted_role IS NOT NULL))
);
CREATE UNIQUE INDEX one_pending_access_request ON access_requests(user_id) WHERE status='PENDING';
CREATE INDEX access_request_history ON access_requests(user_id,created_at DESC);
CREATE TRIGGER log_change AFTER INSERT OR UPDATE ON access_requests
  FOR EACH ROW EXECUTE FUNCTION record_change();
