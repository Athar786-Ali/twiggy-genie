import type { DatabaseSync } from 'node:sqlite';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../security/auth.js';
import {
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  CommerceError,
  getMenu,
  listUserOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  setCartItemQuantity,
  trackOrder,
  viewCart,
} from '../services/commerce.js';
import type { OrderRecord, VegType } from '../types.js';

function handleError(res: Response, err: unknown) {
  if (err instanceof CommerceError) {
    res.status(err.status).json({ error: err.code, message: err.message, ...(err.details ?? {}) });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: 'INTERNAL_ERROR', message });
}

const addCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  notes: z.string().max(160).optional(),
});

const patchCartSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

const placeOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  confirm_high_value: z.boolean().optional(),
  delivery_note: z.string().max(200).optional(),
});

export function createCommerceRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.use(auth);

  router.get('/restaurants', (req: AuthenticatedRequest, res) => {
    try {
      const q = req.query;
      const results = searchRestaurants(db, req.user!, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' && q.city !== 'ALL' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' && q.cuisine !== 'ALL' ? q.cuisine : undefined,
        diet_friendly:
          typeof q.diet_friendly === 'string' && ['veg', 'jain', 'eggetarian', 'nonveg'].includes(q.diet_friendly)
            ? (q.diet_friendly as 'veg' | 'jain' | 'eggetarian' | 'nonveg')
            : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        open_only: q.open_only === 'true',
        limit: q.limit ? Number(q.limit) : 40,
      });
      res.json({ count: results.length, restaurants: results });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/restaurants/:id/menu', (req: AuthenticatedRequest, res) => {
    try {
      const q = req.query;
      const menu = getMenu(db, req.user!, String(req.params.id), {
        query: typeof q.query === 'string' ? q.query : undefined,
        veg_type:
          typeof q.veg_type === 'string' && ['veg', 'egg', 'nonveg'].includes(q.veg_type)
            ? (q.veg_type as VegType)
            : undefined,
        jain_friendly: q.jain_friendly === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
        safe_only: q.safe_only === 'true',
      });
      res.json(menu);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/cart', (req: AuthenticatedRequest, res) => {
    try {
      res.json(viewCart(db, req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/cart/items', (req: AuthenticatedRequest, res) => {
    const parsed = addCartSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_REQUEST', issues: parsed.error.issues });
      return;
    }
    try {
      const cart = addToCart(db, req.user!, parsed.data.dish_id, parsed.data.quantity, parsed.data.notes);
      res.status(200).json(cart);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch('/cart/items/:dishId', (req: AuthenticatedRequest, res) => {
    const parsed = patchCartSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_REQUEST', issues: parsed.error.issues });
      return;
    }
    try {
      const cart = setCartItemQuantity(db, req.user!, String(req.params.dishId), parsed.data.quantity);
      res.json(cart);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete('/cart/items/:dishId', (req: AuthenticatedRequest, res) => {
    try {
      res.json(removeFromCart(db, req.user!, String(req.params.dishId)));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete('/cart', (req: AuthenticatedRequest, res) => {
    try {
      res.json(clearCart(db, req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders/preview', (req: AuthenticatedRequest, res) => {
    try {
      res.json(previewOrder(db, req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders', (req: AuthenticatedRequest, res) => {
    const parsed = placeOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_REQUEST', issues: parsed.error.issues });
      return;
    }
    try {
      const order = placeOrder(db, req.user!, parsed.data);
      res.status(201).json(order);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders', (req: AuthenticatedRequest, res) => {
    try {
      res.json({ orders: listUserOrders(db, req.user!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders/:id', (req: AuthenticatedRequest, res) => {
    try {
      res.json(trackOrder(db, req.user!, String(req.params.id)));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders/:id/cancel', (req: AuthenticatedRequest, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      res.json(cancelOrder(db, req.user!, String(req.params.id), reason));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Demo helper to let users immediately step an order forward during walkthroughs
  router.post('/orders/:id/advance', (req: AuthenticatedRequest, res) => {
    try {
      const order = trackOrder(db, req.user!, String(req.params.id));
      const next = advanceOrderStatus(db, order.id);
      res.json(next);
    } catch (err) {
      handleError(res, err);
    }
  });

  // G3: Live order tracking over SSE
  router.get('/orders/:id/stream', (req: AuthenticatedRequest, res) => {
    try {
      const initial = trackOrder(db, req.user!, String(req.params.id));
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const send = (order: OrderRecord) => {
        res.write(`event: order\ndata: ${JSON.stringify(order)}\n\n`);
      };

      send(initial);

      const onUpdate = (updated: OrderRecord) => {
        if (updated.id === initial.id && updated.user_id === req.user!.id) {
          send(updated);
          if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
            res.write(`event: done\ndata: ${JSON.stringify({ status: updated.status })}\n\n`);
          }
        }
      };

      orderEvents.on('update', onUpdate);
      const keepAlive = setInterval(() => {
        res.write(': ping\n\n');
      }, 15_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        orderEvents.off('update', onUpdate);
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}
