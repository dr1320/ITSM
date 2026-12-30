import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { LoggerService } from '../common/logging/logger.service';
import { NotificationService } from '../notification/notification.service';
import { localDateOf } from '../sla/business-calendar';
import { Database } from '../tickets/database.module';
import type { Actor } from '../tickets/tickets.service';
import { ROTA_COLUMNS, resolve, rotaFromRow } from './people';
import { Rota, coverageGaps, upcomingTurns } from './rota';

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;
const DAY = 86_400_000;
const isAdmin = (a: Actor) => a.roles.includes('tenant_admin');

@Injectable()
export class OnCallService {
  private readonly logger = new LoggerService(OnCallService.name);

  constructor(
    @Inject('DATABASE') private readonly db: Database,
    private readonly notifications: NotificationService,
  ) {}

  private run<T>(actor: Actor, fn: (tx: PoolClient) => Promise<T>) {
    return this.db.withTenant(actor.tenantId, fn, { actorId: actor.id, roles: actor.roles });
  }

  overview(actor: Actor) {
    return this.run(actor, (tx) => this.load(tx));
  }

  setRota(actor: Actor, groupId: string, input: Rota) {
    const rota = input.shifts?.length ? this.fromShifts(input) : input;
    return this.run(actor, async (tx) => {
      try {
        localDateOf(rota.timezone, Date.now());
      } catch {
        throw new BadRequestException(`Unknown time zone "${rota.timezone}"`);
      }
      if (Number.isNaN(Date.parse(rota.startsOn)) || new Date(rota.startsOn).toISOString().slice(0, 10) !== rota.startsOn) throw new BadRequestException('The start date does not exist');
      if (new Set(rota.members).size !== rota.members.length) throw new BadRequestException('Each person can appear once in the rota');
      if (rota.members.length > 50) throw new BadRequestException('A rota can have at most 50 people');
      if ((await tx.query(`SELECT 1 FROM assignment_group WHERE ${TENANT} AND id = $1`, [groupId])).rowCount === 0) throw new NotFoundException('Group not found');
      const { rows } = await tx.query(
        `SELECT u.id FROM app_user u JOIN group_member m ON m.tenant_id = u.tenant_id AND m.user_id = u.id AND m.group_id = $1
          WHERE u.${TENANT} AND u.active AND u.id = ANY($2::uuid[])`,
        [groupId, rota.members],
      );
      if (rows.length !== rota.members.length) throw new BadRequestException('Everyone in the rota must be an active member of the group');
      await tx.query(
        `INSERT INTO oncall_rota (tenant_id, group_id, timezone, handover, shift_days, starts_on, members, updated_by, shifts)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, group_id) DO UPDATE SET timezone = EXCLUDED.timezone, handover = EXCLUDED.handover, shift_days = EXCLUDED.shift_days,
           starts_on = EXCLUDED.starts_on, members = EXCLUDED.members, shifts = EXCLUDED.shifts, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [groupId, rota.timezone, rota.handover, rota.shiftDays, rota.startsOn, rota.members, actor.id, rota.shifts?.length ? JSON.stringify(rota.shifts) : null],
      );
      return this.load(tx);
    });
  }

  removeRota(actor: Actor, groupId: string) {
    return this.run(actor, async (tx) => {
      await tx.query(`DELETE FROM oncall_rota WHERE ${TENANT} AND group_id = $1`, [groupId]);
      return this.load(tx);
    });
  }

  /** Anyone in the group can take a period over themselves; putting someone else on call needs an administrator. */
  async takeOver(actor: Actor, groupId: string, input: { userId: string; startsAt: Date; endsAt: Date }) {
    this.checkPeriod(input.startsAt, input.endsAt, 90);
    if (input.userId !== actor.id && !isAdmin(actor)) throw new ForbiddenException('You can only put yourself on call');
    const result = await this.run(actor, async (tx) => {
      const { rows } = await tx.query(
        `SELECT r.id, g.name FROM oncall_rota r JOIN assignment_group g ON g.tenant_id = r.tenant_id AND g.id = r.group_id WHERE r.${TENANT} AND r.group_id = $1`,
        [groupId],
      );
      if (!rows[0]) throw new NotFoundException('This group has no on-call rota');
      await this.requireStaff(tx, input.userId);
      if (!isAdmin(actor) && (await tx.query(`SELECT 1 FROM group_member WHERE ${TENANT} AND group_id = $1 AND user_id = $2`, [groupId, actor.id])).rowCount === 0) {
        throw new ForbiddenException('You are not a member of this group');
      }
      await tx.query(
        `INSERT INTO oncall_override (tenant_id, rota_id, user_id, starts_at, ends_at, created_by) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
        [rows[0].id, input.userId, input.startsAt, input.endsAt, actor.id],
      );
      return { group: rows[0].name as string, overview: await this.load(tx) };
    });
    if (input.userId !== actor.id) await this.tell(actor, input.userId, `You are on call for ${result.group}`, input);
    return result.overview;
  }

  removeOverride(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const { rowCount } = await tx.query(`DELETE FROM oncall_override WHERE ${TENANT} AND id = $1 AND ($2 OR user_id = $3)`, [id, isAdmin(actor), actor.id]);
      if (rowCount === 0) throw new NotFoundException('Not found, or not yours to remove');
      return this.load(tx);
    });
  }

  /** The reason for an absence is deliberately not asked: colleagues only need to know who covers. */
  async addAbsence(actor: Actor, input: { userId?: string; delegateId?: string | null; startsAt: Date; endsAt: Date }) {
    this.checkPeriod(input.startsAt, input.endsAt, 366);
    const userId = input.userId ?? actor.id;
    if (userId !== actor.id && !isAdmin(actor)) throw new ForbiddenException('You can only enter your own absence');
    if (input.delegateId === userId) throw new BadRequestException('Choose someone else to cover');
    const result = await this.run(actor, async (tx) => {
      const name = await this.requireStaff(tx, userId);
      if (input.delegateId) await this.requireStaff(tx, input.delegateId);
      try {
        await tx.query(
          `INSERT INTO user_absence (tenant_id, user_id, delegate_id, starts_at, ends_at, created_by) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5)`,
          [userId, input.delegateId ?? null, input.startsAt, input.endsAt, actor.id],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23P01') throw new ConflictException('There is already an absence in that period');
        throw e;
      }
      return { name, overview: await this.load(tx) };
    });
    if (input.delegateId && input.delegateId !== actor.id) await this.tell(actor, input.delegateId, `You are covering for ${result.name}`, input);
    return result.overview;
  }

  removeAbsence(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const { rowCount } = await tx.query(`DELETE FROM user_absence WHERE ${TENANT} AND id = $1 AND ($2 OR user_id = $3)`, [id, isAdmin(actor), actor.id]);
      if (rowCount === 0) throw new NotFoundException('Not found, or not yours to remove');
      return this.load(tx);
    });
  }

  // ---------------------------------------------------------- internals --

  /** With shifts, the plain-turn settings are unused; `members` lists everyone who takes part. */
  private fromShifts(input: Rota): Rota {
    const shifts = input.shifts!;
    const names = shifts.map((s) => s.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) throw new BadRequestException('Give each shift its own name');
    for (const s of shifts) if (new Set(s.members).size !== s.members.length) throw new BadRequestException('Each person can appear once in a shift');
    return { ...input, handover: '00:00', shiftDays: 7, members: [...new Set(shifts.flatMap((s) => s.members))], shifts };
  }

  private checkPeriod(from: Date, to: Date, maxDays: number) {
    if (to <= from) throw new BadRequestException('The end must be after the start');
    if (to.getTime() <= Date.now()) throw new BadRequestException('That period is already over');
    if (to.getTime() - from.getTime() > maxDays * DAY) throw new BadRequestException(`The period can be at most ${maxDays} days`);
  }

  private async requireStaff(tx: PoolClient, id: string): Promise<string> {
    const { rows } = await tx.query(`SELECT display_name FROM app_user WHERE ${TENANT} AND id = $1 AND active AND roles::text[] <> '{end_user}'`, [id]);
    if (!rows[0]) throw new BadRequestException('That person is not an active member of staff');
    return rows[0].display_name;
  }

  /** People should hear that they have been put in charge. Never fails the change itself. */
  private async tell(actor: Actor, userId: string, subject: string, p: { startsAt: Date; endsAt: Date }) {
    const time = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    await this.notifications
      .sendNotification({ tenantId: actor.tenantId, userId, channels: ['in_app'], subject, body: `From ${time(p.startsAt)} to ${time(p.endsAt)}`, priority: 'medium' })
      .catch((e) => this.logger.warn('Could not send the cover notification', { error: (e as Error).message }));
  }

  private async load(tx: PoolClient) {
    const now = new Date();
    const groups = (
      await tx.query(
        `SELECT g.id, g.name,
                COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', u.display_name) ORDER BY u.display_name)
                   FROM group_member m JOIN app_user u ON u.tenant_id = m.tenant_id AND u.id = m.user_id AND u.active
                  WHERE m.tenant_id = g.tenant_id AND m.group_id = g.id), '[]') AS members
           FROM assignment_group g WHERE g.${TENANT} ORDER BY g.tier, g.name`,
      )
    ).rows;
    const rotas = new Map((await tx.query(`SELECT ${ROTA_COLUMNS} FROM oncall_rota WHERE ${TENANT}`)).rows.map((r) => [r.group_id, r]));
    const overrides = (
      await tx.query(
        `SELECT id, rota_id, user_id AS "userId", starts_at AS "startsAt", ends_at AS "endsAt" FROM oncall_override WHERE ${TENANT} AND ends_at > now() ORDER BY starts_at LIMIT 500`,
      )
    ).rows;
    const absences = (
      await tx.query(
        `SELECT id, user_id AS "userId", delegate_id AS "delegateId", starts_at AS "startsAt", ends_at AS "endsAt" FROM user_absence WHERE ${TENANT} AND ends_at > now() ORDER BY starts_at LIMIT 500`,
      )
    ).rows;
    const staff = (await tx.query(`SELECT id, display_name AS name FROM app_user WHERE ${TENANT} AND active AND roles::text[] <> '{end_user}' ORDER BY display_name`)).rows;

    const result = [];
    for (const g of groups) {
      const row = rotas.get(g.id);
      const rota = row ? rotaFromRow(row) : null;
      result.push({
        ...g,
        rota,
        // The same lookup a real escalation uses.
        now: rota ? await resolve(tx, { assignment_group_id: g.id, next_group_id: null, assignee_id: null, service_ids: [] }, ['on_call'], { at: now }) : [],
        gaps: rota ? coverageGaps(rota) : [],
        turns: rota ? upcomingTurns(rota, now.getTime(), Math.max(6, rota.members.length)) : [],
        overrides: row ? overrides.filter((o) => o.rota_id === row.id).map(({ id, userId, startsAt, endsAt }) => ({ id, userId, startsAt, endsAt })) : [],
      });
    }
    return { groups: result, absences, staff };
  }
}
