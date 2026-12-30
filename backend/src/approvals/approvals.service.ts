import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { LoggerService } from '../common/logging/logger.service';
import type { Tx } from '../sla/sla.service';
import { Database } from '../tickets/database.module';
import type { Actor } from '../tickets/tickets.service';
import { ApprovalRow, ChangeType, approvers, blocked, standing } from './approval-rules';
import { askActiveStage, loadPeople, requestApproval } from './request-approval';

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;
const POLL_MS = 60_000;
const FINISHED = ['resolved', 'closed', 'cancelled'];

const port = (c: PoolClient): Tx => ({ query: async (sql, params) => (await c.query(sql, params as unknown[])).rows });

export interface ChangePlan {
  changeType: ChangeType;
  plannedStart?: Date;
  plannedEnd?: Date;
  implementationPlan?: string;
  backoutPlan?: string;
}

interface FullRow extends ApprovalRow {
  comment: string | null;
  decided_at: Date | null;
  decided_by: string | null;
  decided_by_name: string | null;
  approver_name: string | null;
  created_at: Date;
}

const isStaff = (a: Actor) => a.roles.some((r) => r !== 'end_user');

@Injectable()
export class ApprovalsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new LoggerService(ApprovalsService.name);
  private timer: NodeJS.Timeout | null = null;
  private polling: Promise<void> | null = null;

  constructor(
    @Inject('PG_POOL') private readonly pool: Pool,
    @Inject('DATABASE') private readonly db: Database,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.polling) return;
      this.polling = this.remind()
        .catch((e) => this.logger.warn('Approval reminders failed; will retry', { error: (e as Error).message }))
        .finally(() => (this.polling = null));
    }, POLL_MS);
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.polling;
  }

  private run<T>(actor: Actor, fn: (tx: PoolClient) => Promise<T>) {
    return this.db.withTenant(actor.tenantId, fn, { actorId: actor.id, roles: actor.roles });
  }

  // ----------------------------------------- called by the ticket service --

  /** In the transaction that creates a change: stores the plan and asks for approval. */
  async startChange(tx: PoolClient, actor: Actor, ticket: { id: string; requesterId: string }, plan: ChangePlan): Promise<void> {
    // "Standard" means approved in advance, so choosing it is itself an approval.
    if (plan.changeType === 'standard' && !actor.roles.some((r) => r === 'change_manager' || r === 'tenant_admin')) {
      throw new ForbiddenException('Only change managers can raise a standard (pre-approved) change');
    }
    if (plan.plannedEnd && !plan.plannedStart) throw new BadRequestException('Give the planned start as well as the end');
    if (plan.plannedStart && plan.plannedEnd && plan.plannedEnd <= plan.plannedStart) throw new BadRequestException('The planned end must be after the start');
    await tx.query(
      `INSERT INTO change_detail (tenant_id, ticket_id, change_type, planned_window, implementation_plan, backout_plan)
       VALUES (current_setting('app.tenant_id')::uuid, $1, $2, CASE WHEN $3::timestamptz IS NOT NULL THEN tstzrange($3, $4) END, $5, $6)`,
      [ticket.id, plan.changeType, plan.plannedStart ?? null, plan.plannedEnd ?? null, plan.implementationPlan?.trim() || null, plan.backoutPlan?.trim() || null],
    );
    if (plan.changeType !== 'standard') {
      await requestApproval(port(tx), { ...ticket, urgent: plan.changeType === 'emergency' }, [{ stage: 1, role: 'change_manager' }]);
    }
  }

  /** Refuses a status change that has to wait for approval, and tidies up after a cancellation. */
  async onStatusChange(tx: PoolClient, ticketId: string, to: string): Promise<void> {
    if (to === 'cancelled') {
      await tx.query(`UPDATE approval SET decision = 'skipped', decided_at = now(), remind_at = NULL WHERE ${TENANT} AND ticket_id = $1 AND decision = 'pending'`, [ticketId]);
      return;
    }
    if (to !== 'in_progress' && to !== 'closed') return;
    const rows = await this.rows(tx, ticketId);
    const reason = blocked(to, standing(rows).status, await this.changeType(tx, ticketId));
    if (reason) throw new BadRequestException(reason);
  }

  // ------------------------------------------------------------- screens --

  /** What waits for this person, and what they decided lately. */
  mine(actor: Actor) {
    return this.run(actor, async (tx) => {
      const { rows } = await tx.query(
        `SELECT a.id, a.round, a.stage, a.approver_role, a.approver_id, a.decision, a.ticket_id, a.created_at,
                t.number, t.title, t.type::text AS type, t.priority, t.requester_id, u.display_name AS requester, c.change_type AS "changeType",
                lower(c.planned_window) AS "plannedStart", upper(c.planned_window) AS "plannedEnd"
           FROM approval a
           JOIN ticket t ON t.tenant_id = a.tenant_id AND t.id = a.ticket_id AND t.status <> 'cancelled'
           JOIN app_user u ON u.tenant_id = t.tenant_id AND u.id = t.requester_id
           LEFT JOIN change_detail c ON c.tenant_id = t.tenant_id AND c.ticket_id = t.id
          WHERE a.${TENANT} AND a.ticket_id IN (SELECT ticket_id FROM approval WHERE ${TENANT} AND decision = 'pending')
          ORDER BY a.created_at LIMIT 2000`,
      );
      const people = await loadPeople(port(tx), rows.map((r) => r.approver_id));
      const byTicket = new Map<string, any[]>();
      for (const r of rows) byTicket.set(r.ticket_id, [...(byTicket.get(r.ticket_id) ?? []), r]);
      const waiting = [...byTicket.values()]
        .flatMap((all) => standing(all).active as any[])
        .filter((r) => approvers(r, r.requester_id, people).may.includes(actor.id))
        .map((r) => ({
          id: r.id, ticketId: r.ticket_id, number: r.number, title: r.title, type: r.type, priority: r.priority, requester: r.requester, changeType: r.changeType,
          plannedStart: r.plannedStart, plannedEnd: r.plannedEnd, since: r.created_at,
          // Administrators may decide everything; this marks what is really addressed to them.
          forMe: approvers(r, r.requester_id, people).ask.includes(actor.id),
        }));
      const decided = await tx.query(
        `SELECT a.id, a.ticket_id AS "ticketId", t.number, t.title, a.decision, a.comment, a.decided_at AS "decidedAt"
           FROM approval a JOIN ticket t ON t.tenant_id = a.tenant_id AND t.id = a.ticket_id
          WHERE a.${TENANT} AND a.decided_by = $1 ORDER BY a.decided_at DESC LIMIT 20`,
        [actor.id],
      );
      return { waiting, decided: decided.rows };
    });
  }

  forTicket(actor: Actor, ticketId: string) {
    return this.run(actor, (tx) => this.view(tx, actor, ticketId));
  }

  decide(actor: Actor, id: string, decision: 'approved' | 'rejected', comment?: string) {
    const note = comment?.trim() || null;
    if (decision === 'rejected' && (note?.length ?? 0) < 5) throw new BadRequestException('Say why, so the requester knows what to change');
    return this.run(actor, async (tx) => {
      const found = await tx.query(`SELECT ticket_id FROM approval WHERE ${TENANT} AND id = $1`, [id]);
      const ticket = found.rows[0] && (await this.lockTicket(tx, found.rows[0].ticket_id));
      if (!ticket) throw new NotFoundException('Approval not found');
      if (ticket.status === 'cancelled') throw new BadRequestException('The ticket was cancelled');
      const rows = await this.rows(tx, ticket.id);
      const row = standing(rows).active.find((r) => r.id === id);
      if (!row) throw new BadRequestException('This has already been decided, or it is not its turn yet');
      const people = await loadPeople(port(tx), [row.approver_id]);
      if (!approvers(row, ticket.requester_id, people).may.includes(actor.id)) {
        throw new ForbiddenException(actor.id === ticket.requester_id ? 'You cannot approve your own request' : 'This is not yours to decide');
      }
      await tx.query(
        `UPDATE approval SET decision = $2, comment = $3, decided_at = now(), decided_by = $4, decided_via = 'web', remind_at = NULL WHERE ${TENANT} AND id = $1`,
        [id, decision, note, actor.id],
      );
      if (decision === 'rejected') {
        await tx.query(
          `UPDATE approval SET decision = 'skipped', decided_at = now(), remind_at = NULL WHERE ${TENANT} AND ticket_id = $1 AND round = $2 AND decision = 'pending'`,
          [ticket.id, row.round],
        );
      }
      const { status } = standing(await this.rows(tx, ticket.id));
      if (status !== 'pending') await this.emit(tx, ticket.id, { actorId: actor.id, status, note });
      // Anyone left in this stage has been asked already; a new stage has not.
      else if (standing(await this.rows(tx, ticket.id)).active[0].stage !== row.stage) await askActiveStage(port(tx), this.subject(ticket));
      return this.view(tx, actor, ticket.id);
    });
  }

  /** After a rejection: a new round with the same approvers. */
  askAgain(actor: Actor, ticketId: string, note: string) {
    return this.run(actor, async (tx) => {
      const ticket = await this.lockTicket(tx, ticketId);
      if (!ticket) throw new NotFoundException('Ticket not found');
      if (!isStaff(actor) && actor.id !== ticket.requester_id) throw new ForbiddenException('Only the requester or IT staff can ask again');
      const rows = await this.rows(tx, ticketId);
      const s = standing(rows);
      if (s.status !== 'rejected' || FINISHED.includes(ticket.status)) throw new BadRequestException('There is no rejected approval to ask for again');
      await tx.query(
        `INSERT INTO ticket_comment (tenant_id, ticket_id, author_id, body, is_internal) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, false)`,
        [ticketId, actor.id, `Approval requested again: ${note.trim()}`],
      );
      const chain = rows.filter((r) => r.round === s.round).map((r) => ({ stage: r.stage, role: r.approver_role }));
      await requestApproval(port(tx), this.subject(ticket), chain, s.round + 1);
      return this.view(tx, actor, ticketId);
    });
  }

  // ----------------------------------------------------------- reminders --

  /** Reminds people of approvals nobody has decided. Public for tests. */
  async remind(): Promise<void> {
    const client = await this.pool.connect();
    let due: Array<{ tenant_id: string; ticket_id: string }>;
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE itsm_worker');
      due = (await client.query(`SELECT DISTINCT tenant_id, ticket_id FROM approval WHERE decision = 'pending' AND remind_at <= now() LIMIT 200`)).rows;
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    for (const { tenant_id, ticket_id } of due) {
      await this.db
        .withTenant(tenant_id, async (tx) => {
          const ticket = await this.lockTicket(tx, ticket_id);
          // Another instance may have sent it while we waited for the lock.
          const still = await tx.query(`SELECT 1 FROM approval WHERE ${TENANT} AND ticket_id = $1 AND decision = 'pending' AND remind_at <= now()`, [ticket_id]);
          if (ticket && still.rowCount) await askActiveStage(port(tx), this.subject(ticket), true);
        }, { roles: ['tenant_admin'] })
        .catch((e) => this.logger.error('Approval reminder failed', e, { ticketId: ticket_id }));
    }
  }

  // ----------------------------------------------------------- internals --

  private subject = (t: { id: string; requester_id: string; change_type: ChangeType | null }) => ({ id: t.id, requesterId: t.requester_id, urgent: t.change_type === 'emergency' });

  /** Decisions on one ticket happen one at a time. Null when the actor may not see it. */
  private async lockTicket(tx: PoolClient, id: string) {
    const { rows } = await tx.query(`SELECT id, status, requester_id FROM ticket WHERE ${TENANT} AND id = $1 FOR UPDATE`, [id]);
    return rows[0] ? { ...rows[0], change_type: await this.changeType(tx, id) } : null;
  }

  private async changeType(tx: PoolClient, ticketId: string): Promise<ChangeType | null> {
    return (await tx.query(`SELECT change_type FROM change_detail WHERE ${TENANT} AND ticket_id = $1`, [ticketId])).rows[0]?.change_type ?? null;
  }

  private async rows(tx: PoolClient, ticketId: string): Promise<FullRow[]> {
    const { rows } = await tx.query(
      `SELECT a.*, d.display_name AS decided_by_name, p.display_name AS approver_name FROM approval a
         LEFT JOIN app_user d ON d.tenant_id = a.tenant_id AND d.id = a.decided_by
         LEFT JOIN app_user p ON p.tenant_id = a.tenant_id AND p.id = a.approver_id
        WHERE a.${TENANT} AND a.ticket_id = $1 ORDER BY a.round DESC, a.stage, a.created_at, a.id`,
      [ticketId],
    );
    return rows;
  }

  private async view(tx: PoolClient, actor: Actor, ticketId: string) {
    const ticket = (await tx.query(`SELECT requester_id, status FROM ticket WHERE ${TENANT} AND id = $1`, [ticketId])).rows[0];
    if (!ticket) throw new NotFoundException('Ticket not found');
    const change = (
      await tx.query(
        `SELECT change_type AS "changeType", lower(planned_window) AS "plannedStart", upper(planned_window) AS "plannedEnd",
                implementation_plan AS "implementationPlan", backout_plan AS "backoutPlan" FROM change_detail WHERE ${TENANT} AND ticket_id = $1`,
        [ticketId],
      )
    ).rows[0];
    const rows = await this.rows(tx, ticketId);
    const s = standing(rows);
    const people = await loadPeople(port(tx), s.active.map((r) => r.approver_id));
    return {
      status: s.status,
      change: change ?? null,
      canAskAgain: s.status === 'rejected' && !FINISHED.includes(ticket.status) && (isStaff(actor) || actor.id === ticket.requester_id),
      steps: rows.map((r) => ({
        id: r.id, round: r.round, stage: r.stage, role: r.approver_role, approver: r.approver_name, decision: r.decision,
        decidedBy: r.decided_by_name, decidedAt: r.decided_at, comment: r.comment,
        canDecide: ticket.status !== 'cancelled' && s.active.some((x) => x.id === r.id) && approvers(r, ticket.requester_id, people).may.includes(actor.id),
      })),
    };
  }

  private async emit(tx: PoolClient, ticketId: string, payload: Record<string, unknown>) {
    await tx.query(
      `INSERT INTO outbox_event (tenant_id, event_type, entity_type, entity_id, payload) VALUES (current_setting('app.tenant_id')::uuid, 'approval.decided', 'ticket', $1, $2)`,
      [ticketId, JSON.stringify(payload)],
    );
  }
}
