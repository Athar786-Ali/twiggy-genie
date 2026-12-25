import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Request, Response, NextFunction } from 'express';
import { CITY_COORDS, config, resolveCity } from '../config.js';
import { normalizeAllergens, normalizeDiet, type DietType, type UserProfile } from '../types.js';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function rowToUserProfile(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    address: String(row.address),
    city: String(row.city),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: normalizeDiet(String(row.diet)),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens_json ?? '[]')) as string[]),
    default_budget: Number(row.default_budget ?? 500),
    created_at: String(row.created_at),
  };
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', config.tokenSecret).update(payloadB64).digest('base64url');
}

export function issueToken(db: DatabaseSync, userId: string, label = 'session', ttlDays = 30): string {
  const user = getUserById(db, userId);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlDays * 86_400_000);

  let rawToken: string;
  if (user) {
    // Self-contained HMAC-SHA256 signed token so serverless cold starts / separate Vercel instances
    // never fail with 401 when verifying a token minted on another instance.
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        jti: crypto.randomBytes(12).toString('base64url'),
        exp: expires.getTime(),
        user,
      }),
    ).toString('base64url');
    rawToken = `twg_v1.${payload}.${signPayload(payload)}`;
  } else {
    rawToken = `twg_${crypto.randomBytes(32).toString('base64url')}`;
  }

  const tokenHash = hashToken(rawToken);
  db.prepare(`
    INSERT INTO auth_tokens (token_hash, user_id, label, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, label, expires.toISOString(), now.toISOString());
  return rawToken;
}

export function revokeToken(db: DatabaseSync, rawToken: string): void {
  const tokenHash = hashToken(rawToken.trim());
  db.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(tokenHash);
  db.prepare('INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at) VALUES (?, ?)').run(
    tokenHash,
    new Date().toISOString(),
  );
}

function hydrateSignedTokenUser(db: DatabaseSync, rawToken: string): UserProfile | null {
  if (!rawToken.startsWith('twg_v1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  let parsed: { exp?: number; user?: UserProfile };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      exp?: number;
      user?: UserProfile;
    };
  } catch {
    return null;
  }
  if (!parsed.exp || parsed.exp < Date.now() || !parsed.user?.id) {
    return null;
  }
  const existing = getUserById(db, parsed.user.id);
  if (existing) return existing;

  // Hydrate missing user record on fresh serverless instances so cart/orders/MCP share the exact profile
  const u = parsed.user;
  const fallbackEmail = u.email || `hydrated-${u.id.toLowerCase()}@twiggy.local`;
  db.prepare(`
    INSERT OR IGNORE INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    u.id,
    fallbackEmail,
    'scrypt:00:00',
    u.name || 'Twiggy Diner',
    u.address,
    u.city,
    u.lat,
    u.lng,
    normalizeDiet(u.diet),
    JSON.stringify(normalizeAllergens(u.allergens)),
    u.default_budget || 500,
    u.created_at || new Date().toISOString(),
  );
  return getUserById(db, u.id);
}

export function getUserByToken(db: DatabaseSync, rawToken: string | null | undefined): UserProfile | null {
  if (!rawToken || !rawToken.trim()) return null;
  const clean = rawToken.trim();
  const tokenHash = hashToken(clean);
  const revoked = db.prepare('SELECT 1 FROM revoked_tokens WHERE token_hash = ?').get(tokenHash);
  if (revoked) return null;
  const row = db.prepare(`
    SELECT u.*, t.expires_at
    FROM auth_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ?
  `).get(tokenHash) as Record<string, unknown> | undefined;
  if (row) {
    if (new Date(String(row.expires_at)).getTime() < Date.now()) {
      db.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return rowToUserProfile(row);
  }
  // Fallback: verify stateless HMAC-SHA256 signed token across serverless instances
  return hydrateSignedTokenUser(db, clean);
}

export function getUserById(db: DatabaseSync, userId: string): UserProfile | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function createUser(
  db: DatabaseSync,
  input: {
    email: string;
    password: string;
    name: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    default_budget?: number;
    is_eval?: boolean;
  },
): UserProfile {
  const city = resolveCity(input.city);
  const coords = CITY_COORDS[city] ?? CITY_COORDS.Bengaluru;
  const id = `U_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const diet: DietType = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Number.isFinite(input.default_budget) && Number(input.default_budget) > 0
    ? Math.round(Number(input.default_budget))
    : 500;
  const address = input.address?.trim() || coords.defaultAddress;
  const lat = Number.isFinite(input.lat) ? Number(input.lat) : coords.lat;
  const lng = Number.isFinite(input.lng) ? Number(input.lng) : coords.lng;

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    hashPassword(input.password),
    input.name.trim() || 'Twiggy Diner',
    address,
    city,
    lat,
    lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.is_eval ? 1 : 0,
    now,
  );

  return getUserById(db, id)!;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  // EventSource (SSE) cannot set custom Authorization headers in browsers; allow query token strictly for SSE GET streams
  if (req.method === 'GET' && typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function requireAuth(db: DatabaseSync) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    const user = getUserByToken(db, token);
    if (!user) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="Twiggy Genie"');
      res.status(401).json({ error: 'Unauthorized: missing or invalid bearer token' });
      return;
    }
    req.user = user;
    req.bearerToken = token!;
    next();
  };
}
