-- =============================================================================
-- 0011: user management, and approvals for changes and requests
-- =============================================================================

-- ------------------------------------------------------------------ users --

-- Set when an administrator hands out a temporary password.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

-- Failed sign-ins and the last one that worked. Kept apart from app_user so that
-- signing in does not write to the audit trail every time.
CREATE TABLE IF NOT EXISTS user_login_state (
  tenant_id     uuid NOT NULL,
  user_id       uuid NOT NULL,
  failed_count  integer NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  last_login_at timestamptz,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE user_login_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_login_state FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_login_state;
CREATE POLICY tenant_isolation ON user_login_state FOR ALL TO itsm_app
  USING (tenant_id = app.tenant_id()) WITH CHECK (tenant_id = app.tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON user_login_state TO itsm_app;

-- Who belongs to a group decides who sees and is alerted about its tickets.
DROP TRIGGER IF EXISTS audit ON group_member;
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON group_member
  FOR EACH ROW EXECUTE FUNCTION app.audit_row('user_id');

-- Same as in 0001, except that password hashes are recorded as changed but never copied.
CREATE OR REPLACE FUNCTION app.audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) - 'embedding' - 'tsv' END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) - 'embedding' - 'tsv' END;
  v_tenant uuid := COALESCE((v_new ->> 'tenant_id'), (v_old ->> 'tenant_id'))::uuid;
  v_entity uuid := COALESCE(v_new ->> TG_ARGV[0], v_old ->> TG_ARGV[0])::uuid;
  v_changed text[];
  v_prev bytea;
  v_hash bytea;
  v_seq bigint;
  v_at timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(n.key ORDER BY n.key) INTO v_changed
      FROM jsonb_each(v_new) n
     WHERE n.value IS DISTINCT FROM v_old -> n.key AND n.key NOT IN ('updated_at', 'version');
    IF v_changed IS NULL THEN RETURN NULL; END IF;        -- nothing meaningful changed
    -- Store only the changed fields: smaller rows, and no unrelated data copied into the log.
    SELECT jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) INTO v_old, v_new FROM unnest(v_changed) k;
  END IF;

  IF v_old ->> 'password_hash' IS NOT NULL THEN v_old := jsonb_set(v_old, '{password_hash}', '"[redacted]"'); END IF;
  IF v_new ->> 'password_hash' IS NOT NULL THEN v_new := jsonb_set(v_new, '{password_hash}', '"[redacted]"'); END IF;

  -- Serialise appends per tenant so the chain has one well-defined order.
  PERFORM pg_advisory_xact_lock(hashtextextended('audit:' || v_tenant::text, 0));
  SELECT last_hash INTO v_prev FROM audit_chain_head WHERE tenant_id = v_tenant;

  v_hash := app.audit_hash(v_prev, v_tenant, app.actor_id(), TG_TABLE_NAME, v_entity, TG_OP, v_old, v_new, v_at);

  INSERT INTO audit_log (tenant_id, actor_id, entity_type, entity_id, action, old_value, new_value,
                         changed_fields, ip_address, request_id, occurred_at, prev_hash, row_hash)
  VALUES (v_tenant, app.actor_id(), TG_TABLE_NAME, v_entity, TG_OP, v_old, v_new, v_changed,
          NULLIF(current_setting('app.client_ip', true), '')::inet,
          NULLIF(current_setting('app.request_id', true), ''), v_at, v_prev, v_hash)
  RETURNING seq INTO v_seq;

  INSERT INTO audit_chain_head (tenant_id, last_hash, last_seq) VALUES (v_tenant, v_hash, v_seq)
  ON CONFLICT (tenant_id) DO UPDATE SET last_hash = EXCLUDED.last_hash, last_seq = EXCLUDED.last_seq;
  RETURN NULL;
END $$;

-- -------------------------------------------------------------- approvals --

-- After a rejection the ticket can be put forward again: a new round, with the old one kept.
ALTER TABLE approval ADD COLUMN IF NOT EXISTS round integer NOT NULL DEFAULT 1;
-- Who decided. May differ from approver_id: a stand-in or an administrator.
ALTER TABLE approval ADD COLUMN IF NOT EXISTS decided_by uuid;
-- Set only while the row's stage is being decided.
ALTER TABLE approval ADD COLUMN IF NOT EXISTS remind_at timestamptz;
ALTER TABLE approval ADD COLUMN IF NOT EXISTS reminders integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS approval_ticket_idx ON approval (tenant_id, ticket_id, round, stage);
CREATE INDEX IF NOT EXISTS approval_remind_idx ON approval (remind_at) WHERE decision = 'pending';

-- The reminder timer finds due rows across tenants as itsm_worker, and nothing more.
DROP POLICY IF EXISTS approval_due ON approval;
CREATE POLICY approval_due ON approval FOR SELECT TO itsm_worker USING (decision = 'pending' AND remind_at IS NOT NULL);
GRANT SELECT ON approval TO itsm_worker;

-- A named approver may read the ticket they decide on, even if they are not IT staff.
DROP POLICY IF EXISTS ticket_visibility ON ticket;
CREATE POLICY ticket_visibility ON ticket AS RESTRICTIVE FOR SELECT TO itsm_app USING (
  CASE
    WHEN app.has_role('tenant_admin') THEN true
    WHEN app.is_staff() THEN
      sensitivity = 'normal' OR EXISTS (
        SELECT 1 FROM group_member gm
         WHERE gm.tenant_id = ticket.tenant_id AND gm.group_id = ticket.assignment_group_id AND gm.user_id = app.actor_id())
    ELSE requester_id = app.actor_id()
  END
  OR EXISTS (SELECT 1 FROM approval a
              WHERE a.tenant_id = ticket.tenant_id AND a.ticket_id = ticket.id AND a.approver_id = app.actor_id())
);
