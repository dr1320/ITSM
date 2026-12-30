import type { Client } from 'pg';

const OFFICE = Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, [{ start: '09:00', end: '17:00' }]]));
const ALWAYS = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ start: '00:00', end: '24:00' }]]));

/**
 * Prepares an empty installation for real use: the organisation, a first
 * administrator (who must change the password at first sign-in), a support
 * group, working hours and SLAs. Does nothing once there is an administrator.
 */
export async function createFirstAdmin(client: Client, env: NodeJS.ProcessEnv, log: (m: string) => void): Promise<void> {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return;
  const tenant = env.DEFAULT_TENANT_ID || '00000000-0000-0000-0000-000000000001';
  const { rowCount } = await client.query(`SELECT 1 FROM app_user WHERE tenant_id = $1 AND active AND 'tenant_admin' = ANY(roles)`, [tenant]);
  if (rowCount) return;
  const password = env.ADMIN_PASSWORD ?? '';
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must have at least 10 characters');

  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    await client.query(`INSERT INTO tenant (id, slug, name) VALUES ($1, 'main', $2) ON CONFLICT DO NOTHING`, [tenant, env.ORGANISATION_NAME?.trim() || 'My organisation']);
    await client.query(
      `INSERT INTO app_user (tenant_id, email, display_name, roles, password_hash, must_change_password)
       VALUES ($1, $2, $3, '{tenant_admin}', crypt($4, gen_salt('bf', 12)), true)
       ON CONFLICT (tenant_id, email) DO UPDATE SET roles = array_append(app_user.roles, 'tenant_admin'), active = true, password_hash = EXCLUDED.password_hash, must_change_password = true`,
      [tenant, email, env.ADMIN_NAME?.trim() || 'Administrator', password],
    );
    const fresh = (await client.query('SELECT 1 FROM business_calendar WHERE tenant_id = $1', [tenant])).rowCount === 0;
    if (fresh) {
      await client.query(`INSERT INTO assignment_group (tenant_id, name, tier) VALUES ($1, 'Service Desk', 1) ON CONFLICT DO NOTHING`, [tenant]);
      const add = async (name: string, week: unknown) =>
        (await client.query(`INSERT INTO business_calendar (tenant_id, name, timezone, week) VALUES ($1, $2, 'UTC', $3) RETURNING id`, [tenant, name, JSON.stringify(week)])).rows[0].id;
      const [always, office] = [await add('24x7', ALWAYS), await add('Office hours', OFFICE)];
      const slas: Array<[string, string, string, string, number, string, number]> = [
        ['P1 response', 'incident', 'response', '{"priority":[1]}', 30, always, 10],
        ['P1 resolution', 'incident', 'resolution', '{"priority":[1]}', 240, always, 10],
        ['P2 response', 'incident', 'response', '{"priority":[2]}', 120, office, 20],
        ['P2 resolution', 'incident', 'resolution', '{"priority":[2]}', 480, office, 20],
        ['P3 to P5 response', 'incident', 'response', '{}', 480, office, 100],
        ['P3 to P5 resolution', 'incident', 'resolution', '{}', 1440, office, 100],
        ['Request fulfilment', 'request', 'resolution', '{}', 2400, office, 100],
      ];
      for (const s of slas) {
        await client.query(`INSERT INTO sla_policy (tenant_id, name, ticket_type, metric, match, target_minutes, calendar_id, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [tenant, ...s]);
      }
    }
    await client.query('COMMIT');
    log(`first administrator ${email} created; the password must be changed at first sign-in`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw new Error(`creating the first administrator failed: ${(e as Error).message}`);
  }
}
