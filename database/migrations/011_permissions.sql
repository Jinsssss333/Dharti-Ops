CREATE TABLE roles (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text UNIQUE NOT NULL,
  name text UNIQUE NOT NULL
);
INSERT INTO roles(code,name) VALUES ('OWNER','Owner'),('ADMIN','Admin'),
  ('DESK_MANAGER','Desk manager'),('FIELD_OPERATOR','Field operator'),('STORE_MECHANIC','Store mechanic');
ALTER TABLE users DROP CONSTRAINT users_role_check,
  ADD FOREIGN KEY (role) REFERENCES roles(code);

CREATE TABLE permissions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text UNIQUE NOT NULL,
  delegable boolean NOT NULL DEFAULT false
);
INSERT INTO permissions(code) VALUES
  ('farmers.view'),
  ('farmers.create'),
  ('fields.create'),
  ('villages.manage'),
  ('calls.create'),
  ('bookings.create'),
  ('bookings.cancel'),
  ('dispatch.view'),
  ('dispatch.assign'),
  ('dispatch.rain'),
  ('invoices.view'),
  ('payments.collect'),
  ('khata.manage'),
  ('disputes.view'),
  ('disputes.accept'),
  ('insights.view'),
  ('jobs.all'),
  ('jobs.view'),
  ('jobs.start'),
  ('jobs.finish'),
  ('jobs.fuel'),
  ('jobs.breakdown'),
  ('jobs.photos'),
  ('equipment.view'),
  ('inventory.view'),
  ('parts.create'),
  ('parts.update'),
  ('rentals.issue'),
  ('rentals.return'),
  ('repairs.create'),
  ('repairs.resolve'),
  ('equipment.create'),
  ('operators.create'),
  ('reports.view'),
  ('payroll.view'),
  ('claims.manage'),
  ('instalments.manage'),
  ('audit.view'),
  ('exports.download');

CREATE TABLE role_permissions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role text NOT NULL REFERENCES roles(code),
  permission text NOT NULL REFERENCES permissions(code),
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE(role,permission)
);
INSERT INTO role_permissions(role,permission) VALUES
  ('DESK_MANAGER','farmers.view'),
  ('DESK_MANAGER','farmers.create'),
  ('DESK_MANAGER','fields.create'),
  ('DESK_MANAGER','villages.manage'),
  ('DESK_MANAGER','calls.create'),
  ('DESK_MANAGER','bookings.create'),
  ('DESK_MANAGER','bookings.cancel'),
  ('DESK_MANAGER','dispatch.view'),
  ('DESK_MANAGER','dispatch.assign'),
  ('DESK_MANAGER','dispatch.rain'),
  ('DESK_MANAGER','invoices.view'),
  ('DESK_MANAGER','payments.collect'),
  ('DESK_MANAGER','khata.manage'),
  ('DESK_MANAGER','disputes.view'),
  ('DESK_MANAGER','disputes.accept'),
  ('DESK_MANAGER','insights.view'),
  ('FIELD_OPERATOR','jobs.view'),
  ('FIELD_OPERATOR','jobs.start'),
  ('FIELD_OPERATOR','jobs.finish'),
  ('FIELD_OPERATOR','jobs.fuel'),
  ('FIELD_OPERATOR','jobs.breakdown'),
  ('FIELD_OPERATOR','jobs.photos'),
  ('STORE_MECHANIC','equipment.view'),
  ('STORE_MECHANIC','inventory.view'),
  ('STORE_MECHANIC','parts.create'),
  ('STORE_MECHANIC','parts.update'),
  ('STORE_MECHANIC','rentals.issue'),
  ('STORE_MECHANIC','rentals.return'),
  ('STORE_MECHANIC','repairs.create'),
  ('STORE_MECHANIC','repairs.resolve');
INSERT INTO role_permissions(role,permission)
  SELECT 'ADMIN',permission FROM role_permissions WHERE role IN ('DESK_MANAGER','STORE_MECHANIC');

CREATE TABLE user_permissions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  permission text NOT NULL REFERENCES permissions(code),
  effect text NOT NULL CHECK(effect IN ('allow','deny','inherit')),
  expires_at timestamptz,
  UNIQUE(user_id,permission)
);
CREATE TABLE permission_requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users,
  permission text NOT NULL REFERENCES permissions(code),
  reason text NOT NULL,
  duration_minutes integer CHECK(duration_minutes>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewer integer REFERENCES users CHECK(reviewer<>user_id),
  reviewed_at timestamptz,
  expires_at timestamptz,
  note text
);
CREATE UNIQUE INDEX one_pending ON permission_requests(user_id,permission) WHERE status='pending';

-- Evaluate overrides at read time so expiry also works for existing sessions.
CREATE FUNCTION effective_permissions(uid integer) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT ARRAY(
    SELECT p.code FROM users u CROSS JOIN permissions p
    LEFT JOIN role_permissions r ON r.role=u.role AND r.permission=p.code
    LEFT JOIN user_permissions x ON x.user_id=u.id AND x.permission=p.code
      AND (x.expires_at IS NULL OR x.expires_at>now()) AND x.effect<>'inherit'
    WHERE u.id=uid AND u.active AND (u.role='OWNER' OR
      (coalesce(x.effect='allow',r.enabled,false) AND
        (p.code='jobs.all' OR p.code NOT LIKE 'jobs.%' OR u.operator_id IS NOT NULL)))
    ORDER BY p.code
  )
$$;

DO $$
DECLARE entity text;
BEGIN
  FOREACH entity IN ARRAY ARRAY['roles','permissions','role_permissions','user_permissions','permission_requests']
  LOOP
    EXECUTE format('CREATE TRIGGER log_change AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION record_change()',entity);
  END LOOP;
END $$;

