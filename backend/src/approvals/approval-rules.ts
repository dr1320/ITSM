/** Who may decide, and where a round of approvals stands. Pure, so all of it is unit-tested. */
import { Absence, standIn } from '../escalation/rota';

export type Decision = 'pending' | 'approved' | 'rejected' | 'skipped';
export type ChangeType = 'standard' | 'normal' | 'emergency';

export interface ApprovalRow {
  id: string;
  round: number;
  stage: number;
  approver_role: string;
  approver_id: string | null;
  decision: Decision;
}

export interface People {
  /** Active users holding a role. */
  holders(role: string): string[];
  active(id: string): boolean;
  away: ReadonlyMap<string, Absence>;
}

const uniq = (ids: string[]) => [...new Set(ids)];

/**
 * People to ask, and everyone allowed to answer. Nobody approves their own
 * request, unless there is no other person who could.
 */
export function approvers(row: Pick<ApprovalRow, 'approver_role' | 'approver_id'>, requesterId: string, p: People): { ask: string[]; may: string[] } {
  const others = (ids: string[]) => ids.filter((id) => id !== requesterId);
  const admins = p.holders('tenant_admin');
  let base = others(row.approver_id && p.active(row.approver_id) ? [row.approver_id] : p.holders(row.approver_role));
  if (base.length === 0) base = others(admins);
  if (base.length === 0) return { ask: admins, may: admins };
  const present = others(base.map((id) => standIn(id, p.away, p.active)).filter((id): id is string => !!id));
  return { ask: uniq(present.length ? present : base), may: uniq([...base, ...present, ...others(admins)]) };
}

/** Rows of the latest round, and what they add up to. */
export function standing(rows: ApprovalRow[]): { status: 'none' | 'pending' | 'approved' | 'rejected'; round: number; active: ApprovalRow[] } {
  if (rows.length === 0) return { status: 'none', round: 0, active: [] };
  const round = Math.max(...rows.map((r) => r.round));
  const current = rows.filter((r) => r.round === round);
  if (current.some((r) => r.decision === 'rejected')) return { status: 'rejected', round, active: [] };
  const pending = current.filter((r) => r.decision === 'pending');
  if (pending.length === 0) return { status: 'approved', round, active: [] };
  // Stages run in order; everyone in one stage must agree.
  const stage = Math.min(...pending.map((r) => r.stage));
  return { status: 'pending', round, active: pending.filter((r) => r.stage === stage) };
}

/** Why a ticket may not move to a status yet, or null. */
export function blocked(to: string, status: ReturnType<typeof standing>['status'], changeType: ChangeType | null): string | null {
  if (status === 'none' || status === 'approved') return null;
  if (to === 'in_progress') {
    if (status === 'rejected') return 'The approval was rejected. Change the plan and ask for approval again.';
    // Emergencies may start at once; the review follows.
    return changeType === 'emergency' ? null : 'This is waiting for approval. Work can start once it is approved.';
  }
  if (to === 'closed' && changeType === 'emergency' && status === 'pending') return 'An emergency change can be closed once its approval has been decided.';
  return null;
}
