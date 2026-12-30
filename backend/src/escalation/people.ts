/**
 * Turns the relationships in a policy ("next group's on-call", "assignee's
 * manager") into the people they mean at a given moment, with holiday cover.
 * Used by the engine and by the preview, so a preview shows exactly what would
 * happen.
 */
import type { PoolClient } from 'pg';
import type { Target } from './policy';
import { Absence, Override, Rota, onCallOrder, standIn } from './rota';

/** What the targets are relative to: a real ticket, or an imagined one in a preview. */
export interface Subject {
  assignee_id: string | null;
  assignment_group_id: string | null;
  next_group_id: string | null;
  /** Affected services (configuration items). */
  service_ids: string[];
}

export interface Person { id: string; name: string; why: string }

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;

export const rotaFromRow = (r: any): Rota => ({ timezone: r.timezone, handover: r.handover, shiftDays: r.shift_days, startsOn: r.starts_on, members: r.members, shifts: r.shifts });
/** starts_on as text: a DATE read through node-postgres would shift with the server's time zone. */
export const ROTA_COLUMNS = `id, group_id, timezone, handover, shift_days, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, members, shifts`;

/** Everyone the targets mean, or the first fallback that reaches somebody. */
export async function recipients(tx: PoolClient, s: Subject, targets: Target[], fallback: Target[], at = new Date()): Promise<{ people: Person[]; usedFallback: boolean }> {
  const found = await resolve(tx, s, targets, { at });
  if (found.length) return { people: found, usedFallback: false };
  for (const target of fallback) {
    const people = await resolve(tx, s, [target], { at });
    if (people.length) return { people, usedFallback: true };
  }
  // Everyone is away with no cover. Alerting someone on holiday beats alerting nobody.
  return { people: await resolve(tx, s, fallback, { at, ignoreAbsence: true }), usedFallback: true };
}

export async function resolve(
  tx: PoolClient,
  s: Subject,
  targets: Target[],
  opts: { at?: Date; ignoreAbsence?: boolean; firstLine?: boolean } = {},
): Promise<Person[]> {
  const at = opts.at ?? new Date();
  const away = opts.ignoreAbsence ? new Map<string, Absence>() : await absences(tx, at);
  // A ticket nobody owns belongs to the first line: the lowest tier with members.
  const group = s.assignment_group_id ?? (opts.firstLine === false ? null : await firstLine(tx));

  const wanted: Array<{ id: string; why: string }> = [];
  const add = (ids: string[], why: string) => ids.forEach((id) => wanted.push({ id, why }));

  for (const target of targets) {
    if (target === 'assignee' && s.assignee_id) add([s.assignee_id], 'assignee');
    else if (target === 'group' && group) add(await members(tx, group), 'in the group');
    else if (target === 'next_group' && s.next_group_id) add(await members(tx, s.next_group_id), 'in the next group');
    else if (target === 'on_call' && group) await addOnCall(group);
    else if (target === 'next_group_on_call' && s.next_group_id) await addOnCall(s.next_group_id);
    else if (target === 'assignee_manager' && s.assignee_id) {
      add(await ids(tx, `SELECT manager_id AS id FROM app_user WHERE ${TENANT} AND id = $1 AND manager_id IS NOT NULL`, [s.assignee_id]), "assignee's manager");
    } else if (target === 'service_owner' && s.service_ids.length) {
      add(await ids(tx, `SELECT DISTINCT service_owner_id AS id FROM config_item WHERE ${TENANT} AND id = ANY($1::uuid[]) AND service_owner_id IS NOT NULL`, [s.service_ids]), 'service owner');
    } else if (target.startsWith('role:')) {
      add(await ids(tx, `SELECT id FROM app_user WHERE ${TENANT} AND active AND $1 = ANY(roles::text[]) ORDER BY id`, [target.slice(5)]), target.slice(5).replace('_', ' '));
    }
  }
  if (wanted.length === 0) return [];

  // Names and "still works here", for the people wanted and anyone who may stand in for them.
  const involved = [...new Set([...wanted.map((w) => w.id), ...[...away.values()].map((a) => a.delegateId).filter((d): d is string => !!d)])];
  const { rows } = await tx.query(`SELECT id, display_name AS name FROM app_user WHERE ${TENANT} AND active AND id = ANY($1::uuid[])`, [involved]);
  const names = new Map<string, string>(rows.map((r) => [r.id, r.name]));

  const people = new Map<string, Person>();
  for (const w of wanted) {
    const id = standIn(w.id, away, (x) => names.has(x));
    if (!id || people.has(id)) continue;
    people.set(id, { id, name: names.get(id)!, why: id === w.id ? w.why : `covering for ${names.get(w.id) ?? 'a colleague'}, ${w.why}` });
  }
  return [...people.values()];

  async function addOnCall(groupId: string) {
    const inGroup = await members(tx, groupId);
    for (const turn of await onCall(tx, groupId, at)) {
      if (!turn.override && !inGroup.includes(turn.userId)) continue; // left the group
      if (!standIn(turn.userId, away, () => true)) continue; // away with nobody covering: ask the next person
      add([turn.userId], turn.backup ? 'on-call backup' : 'on call');
      return;
    }
    add(inGroup, 'in the group, nobody is on call');
  }
}

/** On-call people of a group at a moment, best first. Empty without a rota. */
export async function onCall(tx: PoolClient, groupId: string, at: Date) {
  const { rows } = await tx.query(`SELECT ${ROTA_COLUMNS} FROM oncall_rota WHERE ${TENANT} AND group_id = $1`, [groupId]);
  if (!rows[0]) return [];
  const overrides = await tx.query(
    `SELECT id, user_id AS "userId", starts_at AS "startsAt", ends_at AS "endsAt", created_at AS "createdAt" FROM oncall_override
      WHERE ${TENANT} AND rota_id = $1 AND starts_at <= $2 AND ends_at > $2`,
    [rows[0].id, at],
  );
  return onCallOrder(rotaFromRow(rows[0]), at.getTime(), overrides.rows as Override[]);
}

/** People away at a moment. A delegate who no longer works here counts as no delegate. */
export async function absences(tx: PoolClient, at: Date): Promise<Map<string, Absence>> {
  const { rows } = await tx.query(
    `SELECT a.user_id AS "userId", d.id AS "delegateId" FROM user_absence a
       LEFT JOIN app_user d ON d.tenant_id = a.tenant_id AND d.id = a.delegate_id AND d.active
      WHERE a.${TENANT} AND a.starts_at <= $1 AND a.ends_at > $1`,
    [at],
  );
  return new Map(rows.map((r: Absence) => [r.userId, r]));
}

const ids = async (tx: PoolClient, sql: string, params: unknown[]): Promise<string[]> => (await tx.query(sql, params)).rows.map((r) => r.id);

const members = (tx: PoolClient, groupId: string) =>
  ids(
    tx,
    `SELECT u.id FROM group_member m JOIN app_user u ON u.tenant_id = m.tenant_id AND u.id = m.user_id AND u.active
      WHERE m.tenant_id = current_setting('app.tenant_id')::uuid AND m.group_id = $1 ORDER BY u.id`,
    [groupId],
  );

async function firstLine(tx: PoolClient): Promise<string | null> {
  const [id] = await ids(
    tx,
    `SELECT g.id FROM assignment_group g WHERE g.tenant_id = current_setting('app.tenant_id')::uuid
        AND EXISTS (SELECT 1 FROM group_member m WHERE m.tenant_id = g.tenant_id AND m.group_id = g.id)
      ORDER BY g.tier, g.name LIMIT 1`,
    [],
  );
  return id ?? null;
}
