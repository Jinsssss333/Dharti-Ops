-- Preserve historical records while checking all future inserts and edits.
ALTER TABLE payments ADD CONSTRAINT upi_digits CHECK (method<>'UPI' OR reference ~ '^[0-9]{12}$') NOT VALID;
ALTER TABLE invoices ADD CONSTRAINT exempt_hire CHECK (tax_p=0) NOT VALID;
ALTER TABLE rentals ADD CONSTRAINT minimum_deposit CHECK (deposit_p>=100000) NOT VALID;
ALTER TABLE segments ADD COLUMN supervisor_note text, ADD COLUMN signature text,
  ADD CONSTRAINT long_shift CHECK (meter_end-meter_start<=18 OR nullif(trim(supervisor_note),'') IS NOT NULL) NOT VALID;

CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id integer NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id integer NOT NULL,
  old_value_json jsonb,
  new_value_json jsonb NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION protect_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit history is append-only';
END $$;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION protect_history();

-- The actor is transaction-local. Database maintenance and schema migrations have no API actor.
CREATE FUNCTION record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor_id integer := nullif(current_setting('dharti.actor',true),'')::integer;
  route text := current_setting('dharti.path',true);
  previous jsonb;
  changed jsonb;
  event text;
BEGIN
  IF actor_id IS NULL THEN RETURN NEW; END IF;
  previous := to_jsonb(OLD) - ARRAY['password_hash','signature','breakdown_input'];
  changed := to_jsonb(NEW) - ARRAY['password_hash','signature','breakdown_input'];
  event := CASE
    WHEN TG_TABLE_NAME='bookings' AND changed->>'override_reason' IS DISTINCT FROM previous->>'override_reason' THEN 'QUEUE_OVERRIDE'
    WHEN TG_TABLE_NAME='segments' AND changed->>'decision'='DISPUTED' THEN 'JOB_DISPUTED'
    WHEN TG_TABLE_NAME='segments' AND previous->>'decision'='DISPUTED' THEN 'DISPUTE_RESOLVED'
    WHEN TG_TABLE_NAME='payments' THEN 'PAYMENT_RECORDED'
    WHEN TG_TABLE_NAME='repairs' AND route LIKE '%/breakdown' THEN 'BREAKDOWN_REPORTED'
    WHEN TG_TABLE_NAME='rentals' AND (changed->>'damage_p')::integer>0 THEN 'DEPOSIT_DEDUCTED'
    WHEN TG_TABLE_NAME='assignments' AND route LIKE '/dispatch/rain%' THEN 'RAIN_SHIFT'
    ELSE upper(TG_TABLE_NAME)||'_'||TG_OP END;
  INSERT INTO audit_logs(actor_user_id,actor_role,action,entity_type,entity_id,old_value_json,new_value_json,reason)
  VALUES (actor_id,current_setting('dharti.role'),event,TG_TABLE_NAME,NEW.id,previous,changed,
    coalesce(changed->>'override_reason',changed->>'acceptance_note',changed->>'note',changed->>'issue',changed->>'in_condition'));
  RETURN NEW;
END $$;

DO $$
DECLARE entity text;
BEGIN
  FOREACH entity IN ARRAY ARRAY['users','bookings','assignments','segments','diesel','rentals','repairs',
    'parts','invoices','payments','emis','claims','assets','operators']
  LOOP
    EXECUTE format('CREATE TRIGGER log_change AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION record_change()',entity);
  END LOOP;
END $$;
