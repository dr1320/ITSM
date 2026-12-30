import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import type { PoolClient } from 'pg';
import { BCRYPT_ROUNDS, temporaryPassword } from '../auth/password';
import { Database } from '../tickets/database.module';
import type { Actor } from '../tickets/tickets.service';

const TENANT = `tenant_id = current_setting('app.tenant_id')::uuid`;
/** Accounts used by automation: never signed in to, never edited. */
const HUMAN = `COALESCE(attributes ->> 'kind', '') <> 'system'`;

export interface UserInput {
  email: string;
  displayName: string;
  roles: string[];
  groupIds: string[];
  managerId?: string | null;
  department?: string | null;
  timezone: string;
}

const code = (e: unknown) => (e as { code?: string }).code;

@Injectable()
export class UsersService {
  constructor(@Inject('DATABASE') private readonly db: Database) {}

  private run<T>(actor: Actor, fn: (tx: PoolClient) => Promise<T>) {
    return this.db.withTenant(actor.tenantId, fn, { actorId: actor.id, roles: actor.roles });
  }

  /** The temporary password is returned once and stored only as a hash. */
  async create(actor: Actor, input: UserInput): Promise<{ id: string; temporaryPassword: string }> {
    const password = temporaryPassword();
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    return this.run(actor, async (tx) => {
      await this.check(tx, input, null);
      const { rows } = await tx.query(
        `INSERT INTO app_user (tenant_id, email, display_name, roles, manager_id, department, timezone, password_hash, must_change_password)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3::user_role[], $4, $5, $6, $7, true) RETURNING id`,
        [input.email.trim().toLowerCase(), input.displayName.trim(), input.roles, input.managerId ?? null, input.department?.trim() || null, input.timezone, hash],
      );
      await this.setGroups(tx, rows[0].id, input.groupIds);
      return { id: rows[0].id, temporaryPassword: password };
    });
  }

  update(actor: Actor, id: string, input: UserInput & { active: boolean; updatedAt: string }) {
    return this.run(actor, async (tx) => {
      await this.oneAtATime(tx);
      const before = await this.lock(tx, id);
      if (new Date(before.updated_at).getTime() !== new Date(input.updatedAt).getTime()) throw new ConflictException('Someone else changed this account. Reload and try again.');
      if (id === actor.id && !input.active) throw new BadRequestException('You cannot deactivate your own account');
      if (id === actor.id && !input.roles.includes('tenant_admin')) throw new BadRequestException('You cannot remove your own administrator role');
      await this.check(tx, input, id);
      await tx.query(
        `UPDATE app_user SET email = $2, display_name = $3, roles = $4::user_role[], manager_id = $5, department = $6, timezone = $7, active = $8, updated_at = now()
          WHERE ${TENANT} AND id = $1`,
        [id, input.email.trim().toLowerCase(), input.displayName.trim(), input.roles, input.managerId ?? null, input.department?.trim() || null, input.timezone, input.active],
      );
      await this.setGroups(tx, id, input.groupIds);
      const admins = await tx.query(`SELECT 1 FROM app_user WHERE ${TENANT} AND active AND 'tenant_admin' = ANY(roles) LIMIT 1`);
      if (admins.rowCount === 0) throw new BadRequestException('There must be at least one active administrator');
      if (!input.active) await this.signOut(tx, id);
      const open = await tx.query(`SELECT count(*)::int AS n FROM ticket WHERE ${TENANT} AND assignee_id = $1 AND status NOT IN ('resolved', 'closed', 'cancelled')`, [id]);
      return { openTickets: input.active ? 0 : open.rows[0].n };
    });
  }

  /** Replaces the password with a temporary one, ends all sessions and lifts a lock. */
  async resetPassword(actor: Actor, id: string): Promise<{ temporaryPassword: string }> {
    if (id === actor.id) throw new BadRequestException('Change your own password on your account page');
    const password = temporaryPassword();
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    return this.run(actor, async (tx) => {
      const user = await this.lock(tx, id);
      if (!user.active) throw new BadRequestException('Activate the account first');
      await tx.query(`UPDATE app_user SET password_hash = $2, must_change_password = true, updated_at = now() WHERE ${TENANT} AND id = $1`, [id, hash]);
      await tx.query(`UPDATE user_login_state SET failed_count = 0, locked_until = NULL WHERE ${TENANT} AND user_id = $1`, [id]);
      await this.signOut(tx, id);
      return { temporaryPassword: password };
    });
  }

  // -------------------------------------------------------------- groups --

  groups(actor: Actor) {
    return this.run(actor, (tx) => this.loadGroups(tx));
  }

  createGroup(actor: Actor, input: { name: string; tier: number }) {
    return this.run(actor, async (tx) => {
      await this.checkGroupName(tx, input.name, null);
      await tx.query(`INSERT INTO assignment_group (tenant_id, name, tier) VALUES (current_setting('app.tenant_id')::uuid, $1, $2)`, [input.name.trim(), input.tier]);
      return this.loadGroups(tx);
    });
  }

  updateGroup(actor: Actor, id: string, input: { name: string; tier: number }) {
    return this.run(actor, async (tx) => {
      await this.checkGroupName(tx, input.name, id);
      const { rowCount } = await tx.query(`UPDATE assignment_group SET name = $2, tier = $3 WHERE ${TENANT} AND id = $1`, [id, input.name.trim(), input.tier]);
      if (rowCount === 0) throw new NotFoundException('Group not found');
      return this.loadGroups(tx);
    });
  }

  removeGroup(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      // Deleting cascades to members and the on-call rota, so both have to be emptied on purpose first.
      const used = await tx.query(
        `SELECT EXISTS (SELECT 1 FROM group_member WHERE ${TENANT} AND group_id = $1) AS members, EXISTS (SELECT 1 FROM ticket WHERE ${TENANT} AND assignment_group_id = $1) AS tickets`,
        [id],
      );
      if (used.rows[0].members) throw new ConflictException('The group still has members');
      if (used.rows[0].tickets) throw new ConflictException('Tickets belong to this group, so it has to be kept');
      try {
        const { rowCount } = await tx.query(`DELETE FROM assignment_group WHERE ${TENANT} AND id = $1`, [id]);
        if (rowCount === 0) throw new NotFoundException('Group not found');
      } catch (e) {
        if (code(e) === '23503') throw new ConflictException('Escalation rules or catalog items still use this group');
        throw e;
      }
      return this.loadGroups(tx);
    });
  }

  // ----------------------------------------------------------- internals --

  /** Two administrators removing each other at the same moment must not leave none. */
  private oneAtATime(tx: PoolClient) {
    return tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('users:' || current_setting('app.tenant_id'), 0))`);
  }

  private async lock(tx: PoolClient, id: string) {
    const { rows } = await tx.query(`SELECT id, active, updated_at FROM app_user WHERE ${TENANT} AND id = $1 AND ${HUMAN} FOR UPDATE`, [id]);
    if (!rows[0]) throw new NotFoundException('User not found');
    return rows[0];
  }

  private async check(tx: PoolClient, input: UserInput, id: string | null) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.timezone });
    } catch {
      throw new BadRequestException(`Unknown time zone "${input.timezone}"`);
    }
    const same = await tx.query(`SELECT 1 FROM app_user WHERE ${TENANT} AND lower(email) = lower($1) AND id IS DISTINCT FROM $2::uuid`, [input.email.trim(), id]);
    if (same.rowCount) throw new ConflictException('There is already an account with that email address');
    const groups = await tx.query(`SELECT count(*)::int AS n FROM assignment_group WHERE ${TENANT} AND id = ANY($1::uuid[])`, [input.groupIds]);
    if (groups.rows[0].n !== new Set(input.groupIds).size) throw new BadRequestException('One of the groups does not exist');
    if (input.groupIds.length && !input.roles.some((r) => r !== 'end_user')) throw new BadRequestException('End users cannot belong to a support group. Give a staff role as well.');
    if (!input.managerId) return;
    const chain = await tx.query(
      `WITH RECURSIVE up AS (
         SELECT id, manager_id, 1 AS depth FROM app_user WHERE ${TENANT} AND id = $1 AND ${HUMAN}
         UNION SELECT u.id, u.manager_id, up.depth + 1 FROM app_user u JOIN up ON u.id = up.manager_id WHERE u.${TENANT} AND up.depth < 50
       ) SELECT id FROM up`,
      [input.managerId],
    );
    if (chain.rowCount === 0) throw new BadRequestException('That manager does not exist');
    if (id && chain.rows.some((r) => r.id === id)) throw new BadRequestException('That would make the person their own manager');
  }

  /** Only touches memberships that change, so the audit trail shows exactly those. */
  private async setGroups(tx: PoolClient, userId: string, groupIds: string[]) {
    await tx.query(`DELETE FROM group_member WHERE ${TENANT} AND user_id = $1 AND NOT (group_id = ANY($2::uuid[]))`, [userId, groupIds]);
    await tx.query(
      `INSERT INTO group_member (tenant_id, group_id, user_id) SELECT current_setting('app.tenant_id')::uuid, g, $1 FROM unnest($2::uuid[]) AS g ON CONFLICT DO NOTHING`,
      [userId, groupIds],
    );
  }

  private signOut(tx: PoolClient, id: string) {
    return tx.query('DELETE FROM refresh_token WHERE user_id = $1', [id]);
  }

  private async checkGroupName(tx: PoolClient, name: string, id: string | null) {
    const { rowCount } = await tx.query(`SELECT 1 FROM assignment_group WHERE ${TENANT} AND lower(name) = lower($1) AND id IS DISTINCT FROM $2::uuid`, [name.trim(), id]);
    if (rowCount) throw new ConflictException('There is already a group with that name');
  }

  private async loadGroups(tx: PoolClient) {
    const { rows } = await tx.query(
      `SELECT g.id, g.name, g.tier,
              (SELECT count(*)::int FROM group_member m JOIN app_user u ON u.tenant_id = m.tenant_id AND u.id = m.user_id AND u.active WHERE m.tenant_id = g.tenant_id AND m.group_id = g.id) AS members,
              (SELECT count(*)::int FROM ticket t WHERE t.tenant_id = g.tenant_id AND t.assignment_group_id = g.id AND t.status NOT IN ('resolved', 'closed', 'cancelled')) AS "openTickets"
         FROM assignment_group g WHERE g.${TENANT} ORDER BY g.tier, g.name`,
    );
    return rows;
  }
}
