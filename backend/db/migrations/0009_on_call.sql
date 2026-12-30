-- =============================================================================
-- 0009: on-call rotas, holiday cover and service owners
--
--   oncall_rota      who answers for a group, taking turns
--   oncall_override  someone else takes a period of that rota (swap, sick cover)
--   user_absence     a person is away; alerts go to their delegate
--   config_item.service_owner_id   the person accountable for a service
-- =============================================================================

CREATE TABLE IF NOT EXISTS oncall_rota (
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id) ON DELETE CASCADE,
  group_id   uuid NOT NULL,
  timezone   text NOT NULL,                    -- IANA zone; turns change at local time, across DST
  handover   text NOT NULL CHECK (handover ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  shift_days integer NOT NULL CHECK (shift_days BETWEEN 1 AND 28),
  starts_on  date NOT NULL,
  members    uuid[] NOT NULL CHECK (cardinality(members) BETWEEN 1 AND 50),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, group_id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES assignment_group (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS oncall_override (
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  rota_id    uuid NOT NULL,
  user_id    uuid NOT NULL,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (tenant_id, rota_id) REFERENCES oncall_rota (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS oncall_override_rota ON oncall_override (tenant_id, rota_id, ends_at);

CREATE TABLE IF NOT EXISTS user_absence (
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  user_id     uuid NOT NULL,
  delegate_id uuid,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (ends_at > starts_at),
  CHECK (delegate_id IS DISTINCT FROM user_id),
  -- One absence at a time per person, or "who covers?" has no single answer.
  EXCLUDE USING gist (tenant_id WITH =, user_id WITH =, tstzrange(starts_at, ends_at) WITH &&),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, delegate_id) REFERENCES app_user (tenant_id, id) ON DELETE SET NULL (delegate_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oncall_rota', 'oncall_override', 'user_absence'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL TO itsm_app
                      USING (tenant_id = app.tenant_id()) WITH CHECK (tenant_id = app.tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO itsm_app', t);
    EXECUTE format('DROP TRIGGER IF EXISTS audit ON %I', t);
    EXECUTE format('CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.audit_row(''id'')', t);
  END LOOP;
END $$;

ALTER TABLE config_item ADD COLUMN IF NOT EXISTS service_owner_id uuid;
ALTER TABLE config_item DROP CONSTRAINT IF EXISTS config_item_service_owner_fk;
ALTER TABLE config_item ADD CONSTRAINT config_item_service_owner_fk
  FOREIGN KEY (tenant_id, service_owner_id) REFERENCES app_user (tenant_id, id) ON DELETE SET NULL (service_owner_id);

-- Why each person was alerted ("on call", "covering for ..."), kept with the history.
ALTER TABLE escalation_event ADD COLUMN IF NOT EXISTS people jsonb;
