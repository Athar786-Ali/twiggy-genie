import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../security/auth.js';
import { CommerceError } from '../services/commerce.js';
import {
  addGroupOrderItem,
  createGroupOrder,
  getGroupOrder,
  loadGroupOrderIntoHostCart,
} from '../services/groupOrders.js';

const createGroupSchema = z.object({
  title: z.string().max(80).optional(),
  restaurant_id: z.string().optional(),
});

const addGroupItemSchema = z.object({
  participant_name: z.string().min(1).max(40),
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(20).default(1),
  diet_note: z.string().max(80).optional(),
});

export function createGroupRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.post('/group', auth, (req: AuthenticatedRequest, res) => {
    const parsed = createGroupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid group order request' });
      return;
    }
    try {
      res.status(201).json(createGroupOrder(db, req.user!, parsed.data));
    } catch (err) {
      if (err instanceof CommerceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  // Public read so friends can open the shared link without needing an account
  router.get('/group/:code', (req, res) => {
    try {
      res.json(getGroupOrder(db, String(req.params.code)));
    } catch (err) {
      if (err instanceof CommerceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  // Friends add dishes via shared link
  router.post('/group/:code/items', (req, res) => {
    const parsed = addGroupItemSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid item', issues: parsed.error.issues });
      return;
    }
    try {
      res.status(201).json(addGroupOrderItem(db, String(req.params.code), parsed.data));
    } catch (err) {
      if (err instanceof CommerceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  // Host imports group items into cart (enforcing host diet/allergen guardrails)
  router.post('/group/:code/import', auth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(loadGroupOrderIntoHostCart(db, req.user!, String(req.params.code)));
    } catch (err) {
      if (err instanceof CommerceError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}
