/**
 * Asking for approval, inside the transaction that creates the ticket. Plain
 * functions, so ticket creation and the request router share them.
 */
import type { Tx } from '../sla/sla.service';
import { ApprovalRow, People, approvers, standing } from './approval-rules';

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;

export async function loadPeople(tx: Tx, named: Array<string | null>): Promise<People> {
  const users = await tx.query<{ id: string; roles: string[] }>(
    `SELECT id, roles::text[] AS roles FROM app_user WHERE ${TENANT} AND active AND (roles && '{change_manager,tenant_admin}'::user_role[]
        OR id = ANY($1::uuid[]) OR id IN (SELECT delegate_id FROM user_absence WHERE ${TENANT} AND starts_at <= now() AND ends_at > now()))
      ORDER BY id`,
    [named.filter(Boolean)],
  );
  const away = await tx.query<{ userId: string; delegateId: string | null }>(
    `SELECT user_id AS "userId", delegate_id AS "delegateId" FROM user_absence WHERE ${TENANT} AND starts_at <= now() AND ends_at > now()`,
  );
  const active = new Set(users.map((u) => u.id));
  return {
    holders: (role) => users.filter((u) => u.roles.includes(role)).map((u) => u.id),
    active: (id) => active.has(id),
    away: new Map(away.map((a) => [a.userId, a])),
  };
}

/** Creates one round. A chain entry for "manager" means the requester's own manager. */
export async function requestApproval(
  tx: Tx,
  ticket: { id: string; requesterId: string; urgent?: boolean },
  chain: Array<{ stage: number; role: string }>,
  round = 1,
): Promise<void> {
  if (chain.length === 0) return;
  const [requester] = await tx.query<{ manager_id: string | null }>(`SELECT manager_id FROM app_user WHERE ${TENANT} AND id = $1`, [ticket.requesterId]);
  for (const c of chain) {
    await tx.query(
      `INSERT INTO approval (tenant_id, ticket_id, round, stage, approver_role, approver_id) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
      [ticket.id, round, c.stage, c.role, c.role === 'manager' ? (requester?.manager_id ?? null) : null],
    );
  }
  await askActiveStage(tx, ticket);
}

/** Alerts the people of the stage now being decided, and starts its reminders. */
export async function askActiveStage(tx: Tx, ticket: { id: string; requesterId: string; urgent?: boolean }, reminder = false): Promise<void> {
  const rows = await tx.query<ApprovalRow>(`SELECT id, round, stage, approver_role, approver_id, decision FROM approval WHERE ${TENANT} AND ticket_id = $1`, [ticket.id]);
  const { active } = standing(rows);
  if (active.length === 0) return;
  const people = await loadPeople(tx, active.map((r) => r.approver_id));
  const recipients = new Set(active.flatMap((r) => approvers(r, ticket.requesterId, people).ask));
  await tx.query(
    `UPDATE approval SET remind_at = CASE WHEN reminders + $2 >= 3 THEN NULL ELSE now() + $3::interval END, reminders = reminders + $2 WHERE ${TENANT} AND id = ANY($1::uuid[])`,
    [active.map((r) => r.id), reminder ? 1 : 0, ticket.urgent ? '1 hour' : '24 hours'],
  );
  await tx.query(
    `INSERT INTO outbox_event (tenant_id, event_type, entity_type, entity_id, payload) VALUES (current_setting('app.tenant_id')::uuid, 'approval.requested', 'ticket', $1, $2)`,
    [ticket.id, JSON.stringify({ recipients: [...recipients], reminder, urgent: !!ticket.urgent })],
  );
}
