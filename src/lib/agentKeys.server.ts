import { randomBytes, randomUUID } from 'node:crypto';
import { officeSql } from './office/db';
import { hash, type OfficeUser } from './office/auth';
import { OfficeError } from './office/http';
import { isMissingTable } from './kiosk/plan';

/**
 * Agent access keys: a separate, revocable credential for an agent (a Claude
 * connector) to look up products and designs and make runs. Never a password
 * and never a sign-in session: a key can't print, edit designs or sizes,
 * delete, or manage accounts or keys. Only a SHA-256 of the key is stored.
 */
export const AGENT_KEY_PREFIX = 'lwk_';
const KEY_PATTERN = /^lwk_[A-Za-z0-9_-]{43}$/;
export const NOT_SET_UP = 'Agent access isn’t set up yet (scripts/agent-keys/schema.sql).';

export interface AgentPrincipal { user: OfficeUser; keyId: string; keyName: string }
export interface AgentKeyRow { id: string; name: string; keyPrefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; owner: string }

export function looksLikeAgentKey(value: unknown): value is string { return typeof value === 'string' && KEY_PATTERN.test(value); }
export function newAgentKey(): string { return AGENT_KEY_PREFIX + randomBytes(32).toString('base64url'); }

/** The key's account, with every permission off: the MCP tools decide what a key may do. */
export async function agentFromKey(token: string | null | undefined): Promise<AgentPrincipal | null> {
  if (!looksLikeAgentKey(token)) return null;
  const sql = officeSql();
  const rows = await sql`SELECT k.id, k.name, k.last_used_at, u.id AS user_id, u.username FROM office_agent_keys k
    JOIN office_users u ON u.id=k.user_id WHERE k.key_hash=${hash(token)} AND k.revoked_at IS NULL AND NOT u.disabled`
    .catch((error: unknown) => { if (isMissingTable(error)) return []; throw error; });
  const row = rows[0];
  if (!row) return null;
  // At most one write a minute per key.
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 60_000) {
    await sql`UPDATE office_agent_keys SET last_used_at=now() WHERE id=${row.id}`.catch(() => {});
  }
  return {
    keyId: String(row.id), keyName: String(row.name),
    user: { id: String(row.user_id), username: `${row.username} (agent key “${row.name}”)`, can_print: false, can_edit: false, is_admin: false },
  };
}

function missing(error: unknown): never { if (isMissingTable(error)) throw new OfficeError(NOT_SET_UP, 409); throw error; }

export async function listAgentKeys(): Promise<AgentKeyRow[]> {
  const sql = officeSql();
  const rows = await sql`SELECT k.id, k.name, k.key_prefix, k.created_at, k.last_used_at, k.revoked_at, u.username FROM office_agent_keys k
    JOIN office_users u ON u.id=k.user_id ORDER BY k.revoked_at IS NOT NULL, k.created_at DESC LIMIT 100`.catch(missing);
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return rows.map(r => ({ id: String(r.id), name: String(r.name), keyPrefix: String(r.key_prefix), createdAt: iso(r.created_at)!, lastUsedAt: iso(r.last_used_at), revokedAt: iso(r.revoked_at), owner: String(r.username) }));
}

/** Makes a key for `user`. The key itself is returned this once and never stored. */
export async function createAgentKey(user: OfficeUser, name: string): Promise<{ id: string; key: string }> {
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new OfficeError('Give the key a name, like “Claude label runs”.');
  const key = newAgentKey();
  const id = randomUUID();
  const sql = officeSql();
  await sql`INSERT INTO office_agent_keys(id,user_id,name,key_prefix,key_hash) VALUES(${id},${user.id}::uuid,${clean},${key.slice(0, 10)},${hash(key)})`.catch(missing);
  return { id, key };
}

export async function revokeAgentKey(id: string): Promise<boolean> {
  const sql = officeSql();
  const rows = await sql`UPDATE office_agent_keys SET revoked_at=coalesce(revoked_at,now()) WHERE id=${id}::uuid RETURNING id`.catch(missing);
  return rows.length > 0;
}
