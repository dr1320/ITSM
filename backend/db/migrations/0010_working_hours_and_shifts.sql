-- =============================================================================
-- 0010: editable working hours, and on-call shift patterns
-- =============================================================================

-- Two people editing the same calendar must not silently overwrite each other.
ALTER TABLE business_calendar ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

-- Holidays change deadlines just as hours do, so they belong in the audit trail.
DROP TRIGGER IF EXISTS audit ON calendar_holiday;
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON calendar_holiday
  FOR EACH ROW EXECUTE FUNCTION app.audit_row('calendar_id');

-- Several shifts a day, each with its own people:
--   [{"name":"Night","days":[1,2],"starts":"22:00","ends":"06:00","rotateDays":7,"members":["<user id>"]}]
-- NULL = the simple form: one person at a time for whole turns (handover, shift_days, members).
ALTER TABLE oncall_rota ADD COLUMN IF NOT EXISTS shifts jsonb;
