import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../security/auth.js';
import { getSuggestions } from '../services/suggestions.js';

export function createSuggestionsRouter(db: DatabaseSync): Router {
  const router = Router();
  router.get('/suggestions', requireAuth(db), (req: AuthenticatedRequest, res) => {
    res.json(getSuggestions(db, req.user!));
  });
  return router;
}
