import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { CITY_COORDS, resolveCity } from '../config.js';
import {
  createUser,
  getUserById,
  issueToken,
  requireAuth,
  revokeToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../security/auth.js';
import { normalizeAllergens, normalizeDiet } from '../types.js';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().min(1).max(80),
  address: z.string().min(3).max(240).optional(),
  city: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().positive().max(100000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(240).optional(),
  city: z.string().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().positive().max(100000).optional(),
});

const evalTokenSchema = z.object({
  diet: z.string().default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().max(100000).optional(),
  default_budget: z.number().positive().max(100000).optional(),
  address: z.string().optional(),
  name: z.string().optional(),
});

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  /**
   * Required evaluator contract:
   * POST /api/eval/token
   * Creates a fresh isolated user with the requested profile and returns `{ token, user }`.
   */
  router.post('/eval/token', (req, res) => {
    const parsed = evalTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid eval profile', issues: parsed.error.issues });
      return;
    }
    const { diet, allergens, city, budget, default_budget, address, name } = parsed.data;
    const resolvedCity = resolveCity(city);
    const coords = CITY_COORDS[resolvedCity] ?? CITY_COORDS.Bengaluru;
    const nonce = crypto.randomBytes(6).toString('hex');

    const user = createUser(db, {
      email: `eval-${nonce}@twiggy.local`,
      password: crypto.randomBytes(18).toString('base64url'),
      name: name?.trim() || `Eval User (${normalizeDiet(diet)})`,
      city: resolvedCity,
      address: address?.trim() || coords.defaultAddress,
      lat: coords.lat,
      lng: coords.lng,
      diet: normalizeDiet(diet),
      allergens: normalizeAllergens(allergens),
      default_budget: Math.round(budget ?? default_budget ?? 500),
      is_eval: true,
    });

    const token = issueToken(db, user.id, 'eval-token', 7);
    res.status(200).json({ token, user });
  });

  router.post('/auth/register', (req, res) => {
    const parsed = registerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration details', issues: parsed.error.issues });
      return;
    }
    const emailLower = parsed.data.email.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const user = createUser(db, parsed.data);
    const token = issueToken(db, user.id, 'web-register');
    res.status(201).json({ token, user });
  });

  router.post('/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid email or password format' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(parsed.data.email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const user = getUserById(db, String(row.id))!;
    const token = issueToken(db, user.id, 'web-login');
    res.status(200).json({ token, user });
  });

  router.post('/auth/logout', auth, (req: AuthenticatedRequest, res) => {
    if (req.bearerToken) revokeToken(db, req.bearerToken);
    res.status(200).json({ ok: true });
  });

  router.get('/auth/me', auth, (req: AuthenticatedRequest, res) => {
    res.status(200).json({ user: req.user, token_hint: req.bearerToken ? `${req.bearerToken.slice(0, 8)}...` : null });
  });

  router.put('/auth/profile', auth, (req: AuthenticatedRequest, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile update', issues: parsed.error.issues });
      return;
    }
    const current = req.user!;
    const nextCity = parsed.data.city ? resolveCity(parsed.data.city) : current.city;
    const cityChanged = nextCity !== current.city;
    const coords = CITY_COORDS[nextCity] ?? CITY_COORDS.Bengaluru;

    const nextName = parsed.data.name?.trim() ?? current.name;
    const nextAddress = parsed.data.address?.trim() ?? (cityChanged ? coords.defaultAddress : current.address);
    const nextLat = parsed.data.lat ?? (cityChanged ? coords.lat : current.lat);
    const nextLng = parsed.data.lng ?? (cityChanged ? coords.lng : current.lng);
    const nextDiet = parsed.data.diet ? normalizeDiet(parsed.data.diet) : current.diet;
    const nextAllergens = parsed.data.allergens ? normalizeAllergens(parsed.data.allergens) : current.allergens;
    const nextBudget = parsed.data.default_budget ? Math.round(parsed.data.default_budget) : current.default_budget;

    db.prepare(`
      UPDATE users
      SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?
      WHERE id = ?
    `).run(nextName, nextAddress, nextCity, nextLat, nextLng, nextDiet, JSON.stringify(nextAllergens), nextBudget, current.id);

    const updated = getUserById(db, current.id)!;
    res.status(200).json({ user: updated });
  });

  return router;
}
