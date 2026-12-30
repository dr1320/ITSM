import { BadRequestException, Injectable, UnauthorizedException, Inject } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { LoggerService } from '../common/logging/logger.service';
import { Pool, PoolClient } from 'pg';
import { Database } from '../tickets/database.module';
import { BCRYPT_ROUNDS, passwordProblem } from './password';

/** Wrong passwords in a row before an account is locked, and for how long. */
const MAX_FAILED = 10;
const LOCK_MINUTES = 15;
/** Compared against when there is no such account, so that both answers take equally long. */
const NO_ACCOUNT_HASH = bcrypt.hashSync('no such account', BCRYPT_ROUNDS);

export interface User {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  roles: string[];
  groups: string[];
  avatarUrl?: string;
  /** Signed in with a temporary password: nothing else works until it is changed. */
  mustChangePassword?: boolean;
}

export interface TokenPayload {
  sub: string;
  tenantId: string;
  email: string;
  roles: string[];
  groups: string[];
  type: 'access' | 'refresh';
  /** Unique per token, so two tokens issued in the same second still differ. */
  jti?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * roles is a user_role[] (custom enum array) which node-postgres does not parse,
 * so it is cast to text[] here. Groups come back as uuid[].
 */
const USER_SELECT = `
  SELECT u.id, u.tenant_id, u.email, u.display_name, u.password_hash, u.must_change_password,
         u.roles::text[] AS roles,
         COALESCE(array_agg(gm.group_id) FILTER (WHERE gm.group_id IS NOT NULL), '{}') AS groups
    FROM app_user u
    LEFT JOIN group_member gm ON gm.tenant_id = u.tenant_id AND gm.user_id = u.id`;

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

const USER_GROUP_BY = ' GROUP BY u.tenant_id, u.id';

@Injectable()
export class AuthService {
  private readonly logger: LoggerService;
  private readonly defaultTenantId: string;

  constructor(
    @Inject('PG_POOL') private readonly pool: Pool,
    @Inject('DATABASE') private readonly db: Database,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {
    this.logger = new LoggerService(AuthService.name);
    this.defaultTenantId = this.config.get('DEFAULT_TENANT_ID') || '00000000-0000-0000-0000-000000000001';
  }

  async validateUser(email: string, password: string): Promise<User | null> {
    if (!email || !password) return null;
    return this.db.withTenant(this.defaultTenantId, async (tx: PoolClient) => {
      const result = await tx.query(
        `${USER_SELECT}
          WHERE u.tenant_id = current_setting('app.tenant_id')::uuid
            AND lower(u.email) = lower($1) AND u.active = true
         ${USER_GROUP_BY}`,
        [email.trim()],
      );

      if (result.rows.length === 0) {
        this.logger.warn('Login attempt for non-existent user');
        await bcrypt.compare(password, NO_ACCOUNT_HASH);
        return null;
      }

      const user = result.rows[0];
      // Accounts provisioned through OIDC have no local password.
      if (!user.password_hash) {
        this.logger.warn('Password login attempted for account without a password', { userId: user.id });
        return null;
      }
      const isValid = await bcrypt.compare(password, user.password_hash);
      const { rows } = await tx.query('SELECT locked_until > now() AS locked FROM user_login_state WHERE tenant_id = $1 AND user_id = $2', [user.tenant_id, user.id]);
      if (rows[0]?.locked) {
        this.logger.warn('Login attempt on a locked account', { userId: user.id });
        return null;
      }
      await this.recordLogin(tx, user, isValid);
      if (!isValid) {
        this.logger.warn('Invalid password attempt', { userId: user.id });
        return null;
      }

      return this.mapUser(user);
    });
  }

  private async recordLogin(tx: PoolClient, user: { id: string; tenant_id: string }, ok: boolean) {
    if (ok) {
      await tx.query(
        `INSERT INTO user_login_state (tenant_id, user_id, last_login_at) VALUES ($1, $2, now())
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET failed_count = 0, locked_until = NULL, last_login_at = now()`,
        [user.tenant_id, user.id],
      );
      return;
    }
    await tx.query(
      `INSERT INTO user_login_state AS s (tenant_id, user_id, failed_count) VALUES ($1, $2, 1)
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET
         failed_count = CASE WHEN s.failed_count + 1 >= $3 THEN 0 ELSE s.failed_count + 1 END,
         locked_until = CASE WHEN s.failed_count + 1 >= $3 THEN now() + make_interval(mins => $4) END`,
      [user.tenant_id, user.id, MAX_FAILED, LOCK_MINUTES],
    );
  }

  /** Changes the caller's own password and ends their other sessions. */
  async changePassword(user: User, current: string, next: string): Promise<AuthTokens> {
    // Goes through the normal check, so guessing here also locks the account.
    if (!(await this.validateUser(user.email, current))) throw new BadRequestException('The current password is not right');
    if (current === next) throw new BadRequestException('Choose a password you are not using now');
    const problem = passwordProblem(next, { email: user.email, name: user.name });
    if (problem) throw new BadRequestException(problem);
    const hash = await bcrypt.hash(next, BCRYPT_ROUNDS);
    await this.db.withTenant(
      user.tenantId,
      (tx) => tx.query('UPDATE app_user SET password_hash = $2, must_change_password = false, updated_at = now() WHERE tenant_id = $3 AND id = $1', [user.id, hash, user.tenantId]),
      { actorId: user.id, roles: user.roles },
    );
    await this.revokeAllUserTokens(user.id);
    return this.generateTokens({ ...user, mustChangePassword: false });
  }

  async validateOidcUser(claims: Record<string, unknown>): Promise<User> {
    const email = (claims.email || claims.preferred_username) as string | undefined;
    if (!email) {
      throw new UnauthorizedException('Email claim missing from OIDC token');
    }

    const existing = await this.db.withTenant(this.defaultTenantId, async (tx: PoolClient) => {
      const result = await tx.query(
        `${USER_SELECT}
          WHERE u.tenant_id = current_setting('app.tenant_id')::uuid
            AND lower(u.email) = lower($1) AND u.active = true
         ${USER_GROUP_BY}`,
        [email],
      );
      return result.rows[0];
    });
    if (existing) return this.mapUser(existing);

    if (this.config.get('AUTH_AUTO_PROVISION') === 'true') {
      return this.provisionUser(email, (claims.name as string) || email, claims.sub as string | undefined);
    }
    throw new UnauthorizedException('User not found in tenant');
  }

  private async provisionUser(email: string, name: string, subject?: string): Promise<User> {
    return this.db.withTenant(this.defaultTenantId, async (tx: PoolClient) => {
      const userResult = await tx.query(
        `INSERT INTO app_user (tenant_id, email, display_name, oidc_subject, roles, active)
         VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, '{end_user}', true)
         RETURNING id, tenant_id, email, display_name, roles::text[] AS roles`,
        [email.toLowerCase(), name, subject ?? null],
      );
      const user = userResult.rows[0];
      this.logger.log('Auto-provisioned OIDC user', { userId: user.id, email: user.email });
      return this.mapUser(user);
    });
  }

  async generateTokens(user: User): Promise<AuthTokens> {
    const payload: TokenPayload = {
      sub: user.id,
      tenantId: user.tenantId,
      email: user.email,
      roles: user.roles,
      groups: user.groups,
      type: 'access',
    };

    const accessToken = this.jwtService.sign(payload);
    const refreshToken = this.jwtService.sign(
      { ...payload, type: 'refresh', jti: crypto.randomUUID() },
      { expiresIn: this.config.get('JWT_REFRESH_EXPIRES_IN') || '7d' },
    );

    // Store a hash of the token for revocation. SHA-256, not bcrypt: bcrypt only reads the
    // first 72 bytes, and every JWT for a user shares those, so any token would match.
    const refreshHash = hashToken(refreshToken);
    await this.pool.query(
      `INSERT INTO refresh_token (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
      [user.id, refreshHash],
    );
    // Housekeeping: expired tokens are never useful again.
    await this.pool.query(`DELETE FROM refresh_token WHERE user_id = $1 AND expires_at <= NOW()`, [user.id]);

    return {
      accessToken,
      refreshToken,
      expiresIn: 15 * 60, // 15 minutes
    };
  }

  async refreshTokens(refreshToken: string): Promise<AuthTokens> {
    let payload: TokenPayload;
    try {
      payload = this.jwtService.verify<TokenPayload>(refreshToken);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid token type');
    }

    const stored = await this.pool.query(
      `SELECT id FROM refresh_token
        WHERE user_id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
      [payload.sub, hashToken(refreshToken)],
    );
    const matchId: string | null = stored.rows[0]?.id ?? null;

    if (!matchId) {
      // A validly signed token that is no longer stored was already used: treat as reuse.
      await this.revokeAllUserTokens(payload.sub);
      throw new UnauthorizedException('Refresh token revoked or expired');
    }

    // Rotate: this token is spent, other sessions keep theirs.
    await this.pool.query(`DELETE FROM refresh_token WHERE id = $1`, [matchId]);

    const user = await this.getUserById(payload.sub, payload.tenantId);
    if (!user) throw new UnauthorizedException('User not found');
    return this.generateTokens(user);
  }

  async revokeToken(userId: string, refreshToken: string): Promise<void> {
    await this.pool.query(`DELETE FROM refresh_token WHERE user_id = $1 AND token_hash = $2`, [userId, hashToken(refreshToken)]);
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    await this.pool.query(`DELETE FROM refresh_token WHERE user_id = $1`, [userId]);
    this.logger.log('Revoked all tokens for user', { userId });
  }

  async getUserById(userId: string, tenantId: string = this.defaultTenantId): Promise<User | null> {
    return this.db.withTenant(
      tenantId,
      async (tx: PoolClient) => {
        const result = await tx.query(
          `${USER_SELECT}
            WHERE u.tenant_id = current_setting('app.tenant_id')::uuid
              AND u.id = $1 AND u.active = true
           ${USER_GROUP_BY}`,
          [userId],
        );
        return result.rows[0] ? this.mapUser(result.rows[0]) : null;
      },
      { actorId: userId },
    );
  }

  private mapUser(row: any): User {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      email: row.email,
      name: row.display_name,
      roles: row.roles || [],
      groups: row.groups || [],
      avatarUrl: row.avatar_url ?? undefined,
      mustChangePassword: row.must_change_password === true,
    };
  }
}
