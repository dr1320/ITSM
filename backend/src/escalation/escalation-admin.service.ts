import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ChatChannel, EmailChannel } from '../notification/channels';
import { Database } from '../tickets/database.module';
import type { Actor } from '../tickets/tickets.service';
import { Person, Subject, recipients } from './people';
import { Policy, Step, TEMPLATES, When, findCycle, isSla, selectPolicy, validatePolicy } from './policy';

export interface PreviewInput {
  type: string;
  priority: number;
  groupId?: string | null;
  assigneeId?: string | null;
  serviceId?: string | null;
  /** The moment to imagine; now if left out. */
  at?: Date;
  /** An unsaved policy to try instead of the saved ones. */
  policy?: Policy;
}

export interface PreviewStep { when: When; people: Person[]; usedFallback: boolean; movesTo: string | null }

const COLUMNS = `id, name, match, business_hours AS "businessHours", require_note AS "requireNote", steps, fallback, sort_order AS "sortOrder", version`;
const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;

@Injectable()
export class EscalationAdminService {
  constructor(
    @Inject('DATABASE') private readonly db: Database,
    private readonly chat: ChatChannel,
    private readonly email: EmailChannel,
  ) {}

  private run<T>(actor: Actor, fn: (tx: PoolClient) => Promise<T>) {
    return this.db.withTenant(actor.tenantId, fn, { actorId: actor.id, roles: actor.roles });
  }

  settings(actor: Actor) {
    return this.run(actor, (tx) => this.load(tx));
  }

  /** Replaces all policies. The old ones are kept, switched off. */
  applyTemplate(actor: Actor, name: string) {
    const template = Object.prototype.hasOwnProperty.call(TEMPLATES, name) ? TEMPLATES[name as keyof typeof TEMPLATES] : null;
    if (!template) throw new BadRequestException(`Unknown template "${name}"`);
    return this.run(actor, async (tx) => {
      const percents = await this.percents(tx);
      const errors = template.policies.flatMap((p) => validatePolicy(p, percents).map((e) => `${p.name}: ${e}`));
      if (errors.length) throw new BadRequestException(errors);
      await tx.query(`UPDATE escalation_policy SET active = false, updated_by = $1, updated_at = now() WHERE ${TENANT} AND active`, [actor.id]);
      for (const [i, p] of template.policies.entries()) {
        await tx.query(
          `INSERT INTO escalation_policy (tenant_id, name, match, sort_order, business_hours, require_note, steps, fallback, updated_by)
           VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8)`,
          [p.name, JSON.stringify(p.match), (i + 1) * 10, p.businessHours, p.requireNote, JSON.stringify(p.steps), JSON.stringify(p.fallback), actor.id],
        );
      }
      return this.load(tx);
    });
  }

  updatePolicy(actor: Actor, id: string, version: number, input: Policy) {
    return this.run(actor, async (tx) => {
      const errors = validatePolicy(input, await this.percents(tx));
      if (errors.length) throw new BadRequestException(errors);
      await this.requireSomeone(tx, input.fallback);
      const steps: Step[] = input.steps.map((s) => ({
        when: isSla(s.when) ? { sla: s.when.sla } : { unacknowledged: s.when.unacknowledged },
        notify: [...new Set(s.notify)],
        ...(s.transfer ? { transfer: true } : {}),
      }));
      const { rowCount } = await tx.query(
        `UPDATE escalation_policy SET name = $3, match = $4, business_hours = $5, require_note = $6, steps = $7, fallback = $8,
                version = version + 1, updated_by = $9, updated_at = now()
          WHERE id = $1 AND version = $2 AND active AND ${TENANT}`,
        [id, version, input.name.trim(), JSON.stringify(input.match ?? {}), input.businessHours, input.requireNote, JSON.stringify(steps), JSON.stringify(input.fallback), actor.id],
      );
      if (rowCount === 0) throw new ConflictException('This policy was changed by someone else, or replaced. Reload and try again.');
      return this.load(tx);
    });
  }

  setNextGroup(actor: Actor, groupId: string, nextGroupId: string | null) {
    return this.run(actor, async (tx) => {
      // One change at a time per tenant, or two valid edits could together form a loop.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('escalation-links:' || current_setting('app.tenant_id'), 0))`);
      const { rows } = await tx.query(`SELECT id, escalation_group_id FROM assignment_group WHERE ${TENANT}`);
      const edges = new Map<string, string | null>(rows.map((r) => [r.id, r.escalation_group_id]));
      if (!edges.has(groupId) || (nextGroupId && !edges.has(nextGroupId))) throw new NotFoundException('Group not found');
      if (findCycle(edges, groupId, nextGroupId)) throw new BadRequestException('That would make the groups escalate in a circle');
      await tx.query(`UPDATE assignment_group SET escalation_group_id = $2 WHERE id = $1 AND ${TENANT}`, [groupId, nextGroupId]);
      return this.load(tx);
    });
  }

  setManager(actor: Actor, userId: string, managerId: string | null) {
    return this.run(actor, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('escalation-links:' || current_setting('app.tenant_id'), 0))`);
      const { rows } = await tx.query(`SELECT id, manager_id, active FROM app_user WHERE ${TENANT}`);
      const edges = new Map<string, string | null>(rows.map((r) => [r.id, r.manager_id]));
      if (!edges.has(userId) || (managerId && !rows.some((r) => r.id === managerId && r.active))) throw new NotFoundException('User not found, or not active');
      if (findCycle(edges, userId, managerId)) throw new BadRequestException('That would make people each other\'s manager');
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1 AND ${TENANT}`, [userId, managerId]);
      return this.load(tx);
    });
  }

  setServiceOwner(actor: Actor, serviceId: string, ownerId: string | null) {
    return this.run(actor, async (tx) => {
      if (ownerId && (await tx.query(`SELECT 1 FROM app_user WHERE ${TENANT} AND id = $1 AND active`, [ownerId])).rowCount === 0) throw new NotFoundException('User not found, or not active');
      const { rowCount } = await tx.query(`UPDATE config_item SET service_owner_id = $2 WHERE id = $1 AND ${TENANT}`, [serviceId, ownerId]);
      if (rowCount === 0) throw new NotFoundException('Service not found');
      return this.load(tx);
    });
  }

  /** Who would be alerted, step by step, for a ticket like this. Changes nothing and alerts nobody. */
  preview(actor: Actor, input: PreviewInput) {
    return this.run(actor, async (tx) => {
      if (input.policy) {
        const errors = validatePolicy(input.policy, await this.percents(tx));
        if (errors.length) throw new BadRequestException(errors);
      }
      const saved = (await tx.query(`SELECT ${COLUMNS} FROM escalation_policy WHERE ${TENANT} AND active`)).rows;
      const target = { type: input.type, priority: input.priority, impact: 2, urgency: 2, category: null, channel: 'portal' };
      const policy: Policy | null = input.policy ?? selectPolicy(saved, target);
      if (!policy) return { policyName: null, steps: [] as PreviewStep[] };

      const { rows } = await tx.query(`SELECT id, name, escalation_group_id FROM assignment_group WHERE ${TENANT}`);
      const groups = new Map<string, { name: string; escalation_group_id: string | null }>(rows.map((r) => [r.id, r]));
      const nextOf = (id: string | null) => (id ? groups.get(id)?.escalation_group_id ?? null : null);
      const group = input.groupId ?? null;
      let subject: Subject = {
        assignment_group_id: group, next_group_id: nextOf(group), assignee_id: input.assigneeId ?? null, service_ids: input.serviceId ? [input.serviceId] : [],
      };
      const steps: PreviewStep[] = [];
      for (const step of policy.steps) {
        const { people, usedFallback } = await recipients(tx, subject, step.notify, policy.fallback, input.at);
        const moves = step.transfer ? subject.next_group_id : null;
        steps.push({ when: step.when, people, usedFallback, movesTo: moves ? groups.get(moves)?.name ?? null : null });
        // Later steps see the ticket where this one left it, as in a real escalation.
        if (moves) subject = { ...subject, assignment_group_id: moves, next_group_id: nextOf(moves), assignee_id: null };
      }
      return { policyName: policy.name, steps };
    });
  }

  // ---------------------------------------------------------- internals --

  private async load(tx: PoolClient) {
    const policies = (await tx.query(`SELECT ${COLUMNS} FROM escalation_policy WHERE ${TENANT} AND active ORDER BY sort_order, name`)).rows;
    const groups = (
      await tx.query(
        `SELECT g.id, g.name, g.tier, g.escalation_group_id AS "nextGroupId",
                (SELECT count(*)::int FROM group_member m JOIN app_user u ON u.tenant_id = m.tenant_id AND u.id = m.user_id AND u.active
                  WHERE m.tenant_id = g.tenant_id AND m.group_id = g.id) AS members
           FROM assignment_group g WHERE g.${TENANT} ORDER BY g.tier, g.name`,
      )
    ).rows;
    const staff = (
      await tx.query(
        `SELECT id, display_name AS name, roles::text[] AS roles, manager_id AS "managerId" FROM app_user
          WHERE ${TENANT} AND active AND roles::text[] <> '{end_user}' ORDER BY display_name`,
      )
    ).rows;

    const services = (
      await tx.query(
        `SELECT id, name, criticality, service_owner_id AS "ownerId" FROM config_item
          WHERE ${TENANT} AND lifecycle NOT IN ('retired', 'disposed') ORDER BY criticality, name LIMIT 500`,
      )
    ).rows;
    const rotas = (await tx.query(`SELECT group_id FROM oncall_rota WHERE ${TENANT}`)).rows.map((r) => r.group_id);

    const warnings: string[] = [];
    if (policies.length === 0) warnings.push('No policy is active: tickets are not escalated automatically. Choose a template to start.');
    else if (!policies.some((p) => Object.keys(p.match).length === 0)) warnings.push('No policy matches every ticket, so some tickets are never escalated.');
    const uses = (t: string) => policies.some((p) => (p.steps as Step[]).some((s) => s.notify.includes(t)));
    for (const g of groups) if (g.members === 0) warnings.push(`${g.name} has no active members.`);
    const ends = groups.filter((g) => !g.nextGroupId).map((g) => g.name);
    if ((uses('next_group') || uses('next_group_on_call')) && ends.length === groups.length) warnings.push('No group has a next group yet, so those steps go to the fallback.');
    if (uses('assignee_manager') && !staff.some((u) => u.managerId)) warnings.push('Nobody has a manager set, so "assignee\'s manager" reaches no one.');
    if ((uses('on_call') || uses('next_group_on_call')) && rotas.length === 0) warnings.push('No group has an on-call rota yet, so on-call steps alert the whole group.');
    if (uses('service_owner') && !services.some((s) => s.ownerId)) warnings.push('No service has an owner, so "service owner" reaches no one.');
    if (!this.email.configured && !this.chat.configured) warnings.push('Email and chat are not set up: escalations only appear inside this app.');

    return {
      policies, groups, staff, services, warnings, slaPercents: await this.percents(tx),
      templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, title: t.title, description: t.description })),
    };
  }

  /** Percentages an SLA clock really reports: 100, and whatever the SLA policies warn at. */
  private async percents(tx: PoolClient): Promise<number[]> {
    const { rows } = await tx.query(`SELECT DISTINCT unnest(warn_thresholds) AS p FROM sla_policy WHERE ${TENANT} AND active ORDER BY 1`);
    return [...rows.map((r) => r.p as number).filter((p) => p < 100), 100];
  }

  private async requireSomeone(tx: PoolClient, fallback: string[]) {
    const { rows } = await tx.query(`SELECT 1 FROM app_user WHERE ${TENANT} AND active AND roles::text[] && $1::text[] LIMIT 1`, [fallback.map((f) => f.slice(5))]);
    if (rows.length === 0) throw new BadRequestException('Nobody active has any of the fallback roles, so an escalation could reach no one');
  }
}
