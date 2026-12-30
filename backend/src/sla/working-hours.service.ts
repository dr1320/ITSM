import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Database } from '../tickets/database.module';
import type { Actor } from '../tickets/tickets.service';
import { BusinessCalendar, isBusinessTime, joinOvernight, splitOvernight, validateCalendar } from './business-calendar';
import { PgCalendarRepo } from './pg-calendar.repo';
import { SlaService, Tx } from './sla.service';

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;
/** Changes listed one by one in a preview; the total is always exact. */
const LISTED = 50;

export interface CalendarInput {
  name: string;
  timezone: string;
  week: BusinessCalendar['week'];
  holidays: Array<{ day: string; name: string }>;
}

type Change = Awaited<ReturnType<SlaService['rebase']>>[number];

const port = (c: PoolClient): Tx => ({ query: async (sql, params) => (await c.query(sql, params as unknown[])).rows });
/** What decides deadlines, in a form that can be compared. Names do not matter. */
const hoursKey = (c: BusinessCalendar) =>
  JSON.stringify([c.timezone, [0, 1, 2, 3, 4, 5, 6].map((d) => (c.week[d as 0] ?? []).map((i) => [i.start, i.end])), [...c.holidays].sort()]);

/** Working hours that SLA deadlines are counted in. Every change also moves the open clocks. */
@Injectable()
export class WorkingHoursService {
  constructor(
    @Inject('DATABASE') private readonly db: Database,
    private readonly sla: SlaService,
    private readonly calendars: PgCalendarRepo,
  ) {}

  private run<T>(actor: Actor, fn: (tx: PoolClient) => Promise<T>) {
    return this.db.withTenant(actor.tenantId, fn, { actorId: actor.id, roles: actor.roles });
  }

  overview(actor: Actor) {
    return this.run(actor, (tx) => this.load(tx));
  }

  create(actor: Actor, input: CalendarInput) {
    return this.run(actor, async (tx) => {
      await this.lockAudit(tx);
      const cal = this.toCalendar('new', input);
      await this.checkName(tx, input.name, null);
      const { rows } = await tx.query(
        `INSERT INTO business_calendar (tenant_id, name, timezone, week) VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3) RETURNING id`,
        [input.name.trim(), cal.timezone, JSON.stringify(cal.week)],
      );
      await this.saveHolidays(tx, rows[0].id, input.holidays);
      return this.load(tx);
    });
  }

  /** Which deadlines a change would move. Changes nothing. */
  previewUpdate(actor: Actor, id: string, input: CalendarInput) {
    return this.run(actor, async (tx) => {
      const before = await this.get(tx, id);
      return this.describe(tx, await this.sla.rebase(port(tx), before, this.toCalendar(id, input), { dryRun: true }));
    });
  }

  update(actor: Actor, id: string, version: number, input: CalendarInput) {
    return this.run(actor, async (tx) => {
      await this.lockAudit(tx);
      const after = this.toCalendar(id, input);
      const { rows } = await tx.query(`SELECT version FROM business_calendar WHERE ${TENANT} AND id = $1 FOR UPDATE`, [id]);
      if (!rows[0]) throw new NotFoundException('Working hours not found');
      if (rows[0].version !== version) throw new ConflictException('Someone else changed these working hours. Reload and try again.');
      await this.checkName(tx, input.name, id);
      const before = await this.get(tx, id);
      await tx.query(`UPDATE business_calendar SET name = $2, timezone = $3, week = $4, version = version + 1 WHERE ${TENANT} AND id = $1`, [
        id,
        input.name.trim(),
        after.timezone,
        JSON.stringify(after.week),
      ]);
      await this.saveHolidays(tx, id, input.holidays);
      const moved = hoursKey(before) === hoursKey(after) ? [] : await this.sla.rebase(port(tx), before, after);
      return { ...(await this.load(tx)), moved: moved.length };
    });
  }

  remove(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      await this.lockAudit(tx);
      const { rowCount } = await tx.query(`SELECT 1 FROM business_calendar WHERE ${TENANT} AND id = $1 FOR UPDATE`, [id]);
      if (rowCount === 0) throw new NotFoundException('Working hours not found');
      const { rows } = await tx.query(
        `SELECT EXISTS (SELECT 1 FROM sla_policy WHERE ${TENANT} AND calendar_id = $1) AS policy,
                EXISTS (SELECT 1 FROM sla_instance WHERE ${TENANT} AND calendar_id = $1) AS ticket`,
        [id],
      );
      if (rows[0].policy) throw new ConflictException('An SLA still uses these working hours. Choose other hours for it first.');
      // Closed tickets still show their SLA, which is counted in these hours.
      if (rows[0].ticket) throw new ConflictException('Tickets were measured with these working hours, so they have to be kept.');
      await tx.query(`DELETE FROM business_calendar WHERE ${TENANT} AND id = $1`, [id]);
      return this.load(tx);
    });
  }

  previewPolicy(actor: Actor, policyId: string, calendarId: string) {
    return this.run(actor, async (tx) => {
      const from = await this.policyCalendar(tx, policyId);
      const [before, after] = [await this.get(tx, from), await this.get(tx, calendarId)];
      return this.describe(tx, from === calendarId ? [] : await this.sla.rebase(port(tx), before, after, { policyId, dryRun: true }));
    });
  }

  setPolicyCalendar(actor: Actor, policyId: string, calendarId: string) {
    return this.run(actor, async (tx) => {
      await this.lockAudit(tx);
      const from = await this.policyCalendar(tx, policyId, true);
      if (from === calendarId) return { ...(await this.load(tx)), moved: 0 };
      await tx.query(`SELECT 1 FROM business_calendar WHERE ${TENANT} AND id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[from, calendarId]]);
      const [before, after] = [await this.get(tx, from), await this.get(tx, calendarId)];
      await tx.query(`UPDATE sla_policy SET calendar_id = $2 WHERE ${TENANT} AND id = $1`, [policyId, calendarId]);
      const moved = await this.sla.rebase(port(tx), before, after, { policyId });
      return { ...(await this.load(tx)), moved: moved.length };
    });
  }

  // ---------------------------------------------------------- internals --

  /**
   * Creating a ticket takes the audit lock and then waits for the calendar.
   * Taking both in the same order here means the two can never block each other.
   */
  private async lockAudit(tx: PoolClient) {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('audit:' || current_setting('app.tenant_id')::uuid::text, 0))`);
  }

  private async get(tx: PoolClient, id: string): Promise<BusinessCalendar> {
    if ((await tx.query(`SELECT 1 FROM business_calendar WHERE ${TENANT} AND id = $1`, [id])).rowCount === 0) throw new NotFoundException('Working hours not found');
    return this.calendars.get(port(tx), id);
  }

  private async policyCalendar(tx: PoolClient, id: string, lock = false): Promise<string> {
    const { rows } = await tx.query(`SELECT calendar_id FROM sla_policy WHERE ${TENANT} AND id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!rows[0]) throw new NotFoundException('SLA not found');
    return rows[0].calendar_id;
  }

  private async checkName(tx: PoolClient, name: string, except: string | null) {
    const { rowCount } = await tx.query(`SELECT 1 FROM business_calendar WHERE ${TENANT} AND lower(name) = lower($1) AND id IS DISTINCT FROM $2::uuid`, [name.trim(), except]);
    if (rowCount) throw new ConflictException('There are already working hours with that name');
  }

  private toCalendar(id: string, input: CalendarInput): BusinessCalendar {
    try {
      const days = input.holidays.map((h) => h.day);
      if (new Set(days).size !== days.length) throw new Error('A holiday is listed twice');
      for (const day of days) {
        const t = new Date(`${day}T00:00:00Z`);
        if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== day) throw new Error(`The date ${day} does not exist`);
      }
      for (const [day, list] of Object.entries(input.week)) {
        if (!/^[0-6]$/.test(day) || !Array.isArray(list) || list.length > 10) throw new Error('Days are numbered 0 (Sunday) to 6, each with up to 10 periods');
        for (const i of list) {
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(i?.start) || !/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(i?.end)) throw new Error('Times must look like 09:00');
        }
      }
      const cal: BusinessCalendar = { id, timezone: input.timezone, week: splitOvernight(input.week), holidays: new Set(days) };
      validateCalendar(cal);
      return cal;
    } catch (e) {
      const message = (e as Error).message;
      throw new BadRequestException(e instanceof RangeError ? `Unknown time zone "${input.timezone}"` : /overlap/.test(message) ? 'Two periods overlap' : message);
    }
  }

  /** Only touches holidays that changed, so the audit trail shows exactly those. */
  private async saveHolidays(tx: PoolClient, id: string, holidays: CalendarInput['holidays']) {
    await tx.query(`DELETE FROM calendar_holiday WHERE ${TENANT} AND calendar_id = $1 AND NOT (day = ANY($2::date[]))`, [id, holidays.map((h) => h.day)]);
    await tx.query(
      `INSERT INTO calendar_holiday (tenant_id, calendar_id, day, name)
       SELECT current_setting('app.tenant_id')::uuid, $1, d, n FROM unnest($2::date[], $3::text[]) AS h(d, n)
       ON CONFLICT (tenant_id, calendar_id, day) DO UPDATE SET name = EXCLUDED.name WHERE calendar_holiday.name <> EXCLUDED.name`,
      [id, holidays.map((h) => h.day), holidays.map((h) => h.name.trim())],
    );
  }

  private async describe(tx: PoolClient, changes: Change[]) {
    const listed = [...changes].sort((a, b) => (a.to ?? 0) - (b.to ?? 0)).slice(0, LISTED);
    const { rows } = await tx.query(`SELECT id, number, title FROM ticket WHERE ${TENANT} AND id = ANY($1::uuid[])`, [listed.map((c) => c.ticketId)]);
    const tickets = new Map(rows.map((r) => [r.id, r]));
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return {
      total: changes.length,
      changes: listed.map((c) => ({ number: tickets.get(c.ticketId)?.number, title: tickets.get(c.ticketId)?.title, metric: c.metric, from: iso(c.from), to: iso(c.to) })),
    };
  }

  private async load(tx: PoolClient) {
    const { rows } = await tx.query(
      `SELECT c.id, c.name, c.timezone, c.week, c.version,
              COALESCE((SELECT json_agg(json_build_object('day', to_char(h.day, 'YYYY-MM-DD'), 'name', h.name) ORDER BY h.day)
                 FROM calendar_holiday h WHERE h.tenant_id = c.tenant_id AND h.calendar_id = c.id), '[]') AS holidays,
              (SELECT count(*)::int FROM sla_instance s WHERE s.tenant_id = c.tenant_id AND s.calendar_id = c.id AND s.state IN ('running', 'paused')) AS "openClocks"
         FROM business_calendar c WHERE c.${TENANT} ORDER BY c.name`,
    );
    const policies = await tx.query(
      `SELECT id, name, ticket_type AS "ticketType", metric, target_minutes AS "targetMinutes", calendar_id AS "calendarId"
         FROM sla_policy WHERE ${TENANT} AND active ORDER BY ticket_type, sort_order, name, metric`,
    );
    const now = Date.now();
    return {
      calendars: rows.map((c) => ({
        ...c,
        week: joinOvernight(c.week),
        openNow: isBusinessTime({ id: c.id, timezone: c.timezone, week: c.week, holidays: new Set(c.holidays.map((h: { day: string }) => h.day)) }, now),
      })),
      policies: policies.rows,
    };
  }
}
