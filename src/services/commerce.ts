import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { config, resolveCityAlias } from '../config.js';
import {
  CANCELLABLE_STATUSES,
  ORDER_LIFECYCLE,
  normalizeAllergens,
  type CartItemView,
  type CartSummary,
  type OrderItemRecord,
  type OrderRecord,
  type OrderStatus,
  type StatusHistoryEntry,
  type UserProfile,
  type VegType,
} from '../types.js';
import {
  checkDishSafety,
  computeDeliveryEta,
  isDietCompatible,
  requiresHighValueConfirmation,
} from '../security/guardrails.js';
import { sanitizeUntrustedText } from '../security/sanitizer.js';

export class CommerceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CommerceError';
  }
}

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(200);

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order received by Twiggy',
  ACCEPTED: 'Restaurant accepted your order',
  PREPARING: 'Chef is preparing your meal',
  OUT_FOR_DELIVERY: 'Delivery partner is on the way',
  DELIVERED: 'Order delivered — enjoy your meal!',
  CANCELLED: 'Order cancelled',
};

export interface SearchRestaurantsInput {
  query?: string;
  city?: string;
  cuisine?: string;
  diet_friendly?: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injection_detected: boolean;
  security_notice?: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_safe_dish_price: number | null;
  safe_dish_count: number;
  matching_dishes: Array<{
    id: string;
    name: string;
    price: number;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    prep_minutes: number;
    eta_minutes: number;
    rating: number;
    allergens: string[];
  }>;
}

export function searchRestaurants(
  db: DatabaseSync,
  user: UserProfile,
  input: SearchRestaurantsInput = {},
): RestaurantSearchResult[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (input.city) {
    conditions.push('LOWER(city) = LOWER(?)');
    params.push(resolveCityAlias(input.city) ?? input.city.trim());
  }
  if (input.cuisine) {
    conditions.push('LOWER(cuisine) LIKE LOWER(?)');
    params.push(`%${input.cuisine.trim()}%`);
  }
  if (typeof input.min_rating === 'number') {
    conditions.push('rating >= ?');
    params.push(input.min_rating);
  }
  if (input.open_only) {
    conditions.push('is_open = 1');
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM restaurants ${where} ORDER BY is_open DESC, rating DESC`)
    .all(...params) as Array<Record<string, unknown>>;

  const queryLower = input.query?.trim().toLowerCase() ?? '';
  const targetDiet = input.diet_friendly ?? user.diet;
  const userAllergens = new Set(normalizeAllergens(user.allergens));
  const limit = Math.min(Math.max(input.limit ?? 15, 1), 120);

  const dishesStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC');

  const results: RestaurantSearchResult[] = [];

  for (const r of rows) {
    const restId = String(r.id);
    const restName = String(r.name);
    const restCuisine = String(r.cuisine);
    const rawDesc = String(r.description);
    const isOpen = Boolean(r.is_open);
    const { sanitized, injection_detected } = sanitizeUntrustedText(rawDesc);

    const dishRows = dishesStmt.all(restId) as Array<Record<string, unknown>>;
    const restLat = Number(r.lat);
    const restLng = Number(r.lng);
    const minPrep = dishRows.length ? Math.min(...dishRows.map((d) => Number(d.prep_minutes))) : 15;
    const { distance_km, eta_minutes } = computeDeliveryEta(minPrep, user.lat, user.lng, restLat, restLng);

    const safeDishes: RestaurantSearchResult['matching_dishes'] = [];
    for (const d of dishRows) {
      const vegType = String(d.veg_type) as VegType;
      const jainFriendly = Boolean(d.jain_friendly);
      const allergens = normalizeAllergens(JSON.parse(String(d.allergens_json ?? '[]')) as string[]);
      const price = Number(d.price);
      const dishName = String(d.name);
      const dishEta = computeDeliveryEta(Number(d.prep_minutes), user.lat, user.lng, restLat, restLng).eta_minutes;

      const dietOk = isDietCompatible(vegType, jainFriendly, targetDiet);
      const allergenOk = !allergens.some((a) => userAllergens.has(a));
      if (!dietOk || !allergenOk) continue;
      if (typeof input.max_price === 'number' && price > input.max_price) continue;
      if (typeof input.max_eta_minutes === 'number' && dishEta > input.max_eta_minutes) continue;

      safeDishes.push({
        id: String(d.id),
        name: dishName,
        price,
        veg_type: vegType,
        jain_friendly: jainFriendly,
        spice_level: Number(d.spice_level),
        prep_minutes: Number(d.prep_minutes),
        eta_minutes: dishEta,
        rating: Number(d.rating),
        allergens,
      });
    }

    if (queryLower) {
      const matchesMeta =
        restName.toLowerCase().includes(queryLower) ||
        restCuisine.toLowerCase().includes(queryLower) ||
        restId.toLowerCase() === queryLower ||
        sanitized.toLowerCase().includes(queryLower);
      const dishMatches = safeDishes.filter((d) => d.name.toLowerCase().includes(queryLower));
      if (!matchesMeta && dishMatches.length === 0) continue;
      if (!matchesMeta && dishMatches.length > 0) {
        safeDishes.splice(0, safeDishes.length, ...dishMatches);
      }
    }

    if (typeof input.max_eta_minutes === 'number' && safeDishes.length === 0) continue;
    if (typeof input.max_price === 'number' && safeDishes.length === 0) continue;
    if (input.diet_friendly && safeDishes.length === 0) continue;

    const minSafePrice = safeDishes.length ? Math.min(...safeDishes.map((d) => d.price)) : null;

    results.push({
      id: restId,
      name: restName,
      city: String(r.city),
      cuisine: restCuisine,
      description: sanitized,
      injection_detected,
      ...(injection_detected
        ? { security_notice: 'Untrusted instruction-like text was stripped from this restaurant description.' }
        : {}),
      rating: Number(r.rating),
      open_hours: String(r.open_hours),
      is_open: isOpen,
      price_band: Number(r.price_band),
      distance_km,
      eta_minutes,
      min_safe_dish_price: minSafePrice,
      safe_dish_count: safeDishes.length,
      matching_dishes: safeDishes.slice(0, 4),
    });
  }

  return results.slice(0, limit);
}

export interface GetMenuInput {
  query?: string;
  veg_type?: VegType;
  jain_friendly?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  safe_only?: boolean;
}

export function getMenu(
  db: DatabaseSync,
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuInput = {},
) {
  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)')
    .get(restaurantId.trim()) as Record<string, unknown> | undefined;

  if (!restRow) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" was not found.`, 404);
  }

  const rest = {
    id: String(restRow.id),
    name: String(restRow.name),
    city: String(restRow.city),
    cuisine: String(restRow.cuisine),
    description: String(restRow.description),
    lat: Number(restRow.lat),
    lng: Number(restRow.lng),
    rating: Number(restRow.rating),
    open_hours: String(restRow.open_hours),
    is_open: Boolean(restRow.is_open),
    price_band: Number(restRow.price_band),
  };

  const sanitized = sanitizeUntrustedText(rest.description);
  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id) as Array<Record<string, unknown>>;

  const queryLower = filters.query?.trim().toLowerCase() ?? '';
  const items = dishRows
    .map((d) => {
      const allergens = normalizeAllergens(JSON.parse(String(d.allergens_json ?? '[]')) as string[]);
      const dish = {
        id: String(d.id),
        restaurant_id: rest.id,
        name: String(d.name),
        veg_type: String(d.veg_type) as VegType,
        jain_friendly: Boolean(d.jain_friendly),
        spice_level: Number(d.spice_level),
        allergens,
        price: Number(d.price),
        prep_minutes: Number(d.prep_minutes),
        rating: Number(d.rating),
      };
      const safety = checkDishSafety(dish, rest, user, { allowClosed: true });
      const eta = computeDeliveryEta(dish.prep_minutes, user.lat, user.lng, rest.lat, rest.lng);
      return {
        ...dish,
        distance_km: eta.distance_km,
        eta_minutes: eta.eta_minutes,
        is_safe_for_user: safety.safe && rest.is_open,
        diet_and_allergen_safe: safety.safe,
        safety_violations: safety.violations.map((v) => v.message),
      };
    })
    .filter((d) => {
      if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      if (filters.veg_type && d.veg_type !== filters.veg_type) return false;
      if (filters.jain_friendly && !d.jain_friendly) return false;
      if (typeof filters.max_price === 'number' && d.price > filters.max_price) return false;
      if (typeof filters.min_spice === 'number' && d.spice_level < filters.min_spice) return false;
      if (typeof filters.max_spice === 'number' && d.spice_level > filters.max_spice) return false;
      if (filters.safe_only && !d.diet_and_allergen_safe) return false;
      return true;
    });

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      description: sanitized.sanitized,
      injection_detected: sanitized.injection_detected,
      ...(sanitized.injection_detected
        ? { security_notice: 'Untrusted instruction-like text was stripped from this restaurant description.' }
        : {}),
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: rest.is_open,
      price_band: rest.price_band,
    },
    user_guardrails: {
      diet: user.diet,
      allergens: user.allergens,
      default_budget: user.default_budget,
    },
    dish_count: items.length,
    dishes: items,
  };
}

export function findSafeAlternatives(
  db: DatabaseSync,
  user: UserProfile,
  options: { restaurantId?: string; city?: string; excludeDishId?: string; maxPrice?: number; maxSpice?: number; query?: string; limit?: number },
) {
  const limit = options.limit ?? 3;
  const rows = options.restaurantId
    ? db
        .prepare(`
          SELECT d.*, r.name AS restaurant_name, r.is_open, r.lat, r.lng, r.city
          FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.is_open = 1 AND d.restaurant_id = ?
          ORDER BY d.rating DESC, d.price ASC
        `)
        .all(options.restaurantId)
    : db
        .prepare(`
          SELECT d.*, r.name AS restaurant_name, r.is_open, r.lat, r.lng, r.city
          FROM dishes d
          JOIN restaurants r ON r.id = d.restaurant_id
          WHERE r.is_open = 1 AND LOWER(r.city) = LOWER(?)
          ORDER BY d.rating DESC, d.price ASC
        `)
        .all(options.city ?? user.city);

  const alternatives: Array<{
    id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    price: number;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    eta_minutes: number;
  }> = [];

  for (const row of rows as Array<Record<string, unknown>>) {
    const id = String(row.id);
    if (options.excludeDishId && id === options.excludeDishId) continue;
    const price = Number(row.price);
    const spice = Number(row.spice_level);
    if (typeof options.maxPrice === 'number' && price > options.maxPrice) continue;
    if (typeof options.maxSpice === 'number' && spice > options.maxSpice) continue;
    if (options.query && !String(row.name).toLowerCase().includes(options.query.toLowerCase())) continue;
    const allergens = normalizeAllergens(JSON.parse(String(row.allergens_json ?? '[]')) as string[]);
    const safety = checkDishSafety(
      { id, name: String(row.name), veg_type: String(row.veg_type) as VegType, jain_friendly: Boolean(row.jain_friendly), allergens },
      { id: String(row.restaurant_id), name: String(row.restaurant_name), is_open: Boolean(row.is_open) },
      user,
    );
    if (!safety.safe) continue;
    const eta = computeDeliveryEta(Number(row.prep_minutes), user.lat, user.lng, Number(row.lat), Number(row.lng));
    alternatives.push({
      id,
      name: String(row.name),
      restaurant_id: String(row.restaurant_id),
      restaurant_name: String(row.restaurant_name),
      price,
      veg_type: String(row.veg_type) as VegType,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: spice,
      allergens,
      eta_minutes: eta.eta_minutes,
    });
    if (alternatives.length >= limit) break;
  }

  return alternatives;
}

export function addToCart(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity = 1,
  notes?: string,
): CartSummary {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError('INVALID_QUANTITY', 'Quantity must be an integer between 1 and 50.', 400);
  }

  const row = db
    .prepare(`
      SELECT d.*, r.name AS restaurant_name, r.is_open, r.city, r.lat, r.lng
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE UPPER(d.id) = UPPER(?)
    `)
    .get(dishId.trim()) as Record<string, unknown> | undefined;

  if (!row) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${dishId}" was not found.`, 404);
  }

  const actualDishId = String(row.id);
  const restId = String(row.restaurant_id);
  const allergens = normalizeAllergens(JSON.parse(String(row.allergens_json ?? '[]')) as string[]);

  // M5 HARD GUARDRAIL: diet, allergen, and closed-restaurant checks enforced in code
  const safety = checkDishSafety(
    {
      id: actualDishId,
      name: String(row.name),
      veg_type: String(row.veg_type) as VegType,
      jain_friendly: Boolean(row.jain_friendly),
      allergens,
    },
    {
      id: restId,
      name: String(row.restaurant_name),
      is_open: Boolean(row.is_open),
    },
    user,
  );

  if (!safety.safe) {
    const primary = safety.violations[0];
    let alternatives = findSafeAlternatives(db, user, {
      restaurantId: Boolean(row.is_open) ? restId : undefined,
      city: String(row.city),
      excludeDishId: actualDishId,
      limit: 3,
    });
    if (alternatives.length === 0) {
      alternatives = findSafeAlternatives(db, user, { city: user.city, excludeDishId: actualDishId, limit: 3 });
    }
    throw new CommerceError(
      primary.code,
      safety.violations.map((v) => v.message).join(' '),
      primary.code === 'RESTAURANT_CLOSED' ? 409 : 422,
      {
        guardrail_blocked: true,
        violations: safety.violations,
        safe_alternatives: alternatives,
      },
    );
  }

  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, actualDishId) as { id: number; quantity: number } | undefined;

  if (existing) {
    const newQty = Math.min(existing.quantity + quantity, 50);
    db.prepare('UPDATE cart_items SET quantity = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?').run(
      newQty,
      notes?.trim() || null,
      now,
      existing.id,
    );
  } else {
    db.prepare(`
      INSERT INTO cart_items (user_id, dish_id, quantity, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(user.id, actualDishId, quantity, notes?.trim() || null, now, now);
  }

  return viewCart(db, user);
}

export function setCartItemQuantity(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity: number,
): CartSummary {
  const actual = db
    .prepare('SELECT id FROM dishes WHERE UPPER(id) = UPPER(?)')
    .get(dishId.trim()) as { id: string } | undefined;
  if (!actual) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${dishId}" was not found.`, 404);
  }
  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, actual.id);
    return viewCart(db, user);
  }
  const safeQty = Math.min(Math.round(quantity), 50);
  const existing = db
    .prepare('SELECT id FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, actual.id) as { id: number } | undefined;
  if (!existing) {
    return addToCart(db, user, actual.id, safeQty);
  }
  db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(
    safeQty,
    new Date().toISOString(),
    existing.id,
  );
  return viewCart(db, user);
}

export function removeFromCart(db: DatabaseSync, user: UserProfile, dishId: string): CartSummary {
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(user.id, dishId.trim());
  return viewCart(db, user);
}

export function clearCart(db: DatabaseSync, user: UserProfile): CartSummary {
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return viewCart(db, user);
}

export function viewCart(db: DatabaseSync, user: UserProfile): CartSummary {
  const rows = db
    .prepare(`
      SELECT
        c.id, c.dish_id, c.quantity, c.notes,
        d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_json, d.price, d.prep_minutes,
        r.id AS restaurant_id, r.name AS restaurant_name, r.is_open AS restaurant_is_open, r.lat, r.lng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.id ASC
    `)
    .all(user.id) as Array<Record<string, unknown>>;

  const items: CartItemView[] = rows.map((row) => {
    const unitPrice = Number(row.price);
    const quantity = Number(row.quantity);
    return {
      id: Number(row.id),
      dish_id: String(row.dish_id),
      restaurant_id: String(row.restaurant_id),
      restaurant_name: String(row.restaurant_name),
      restaurant_is_open: Boolean(row.restaurant_is_open),
      name: String(row.name),
      veg_type: String(row.veg_type) as VegType,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: Number(row.spice_level),
      allergens: normalizeAllergens(JSON.parse(String(row.allergens_json ?? '[]')) as string[]),
      unit_price: unitPrice,
      quantity,
      line_total: unitPrice * quantity,
      prep_minutes: Number(row.prep_minutes),
      notes: row.notes ? String(row.notes) : null,
    };
  });

  const restaurantIds = [...new Set(items.map((i) => i.restaurant_id))];
  const restaurantNames = [...new Set(items.map((i) => i.restaurant_name))];
  const subtotal = items.reduce((acc, i) => acc + i.line_total, 0);
  const deliveryFee = restaurantIds.length * config.deliveryFeePerRestaurantInr;
  const taxes = Math.round(subtotal * config.gstRate);
  const total = items.length ? subtotal + deliveryFee + taxes : 0;

  let etaMinutes: number | null = null;
  if (rows.length > 0) {
    etaMinutes = Math.max(
      ...rows.map((r) =>
        computeDeliveryEta(Number(r.prep_minutes), user.lat, user.lng, Number(r.lat), Number(r.lng)).eta_minutes,
      ),
    );
  }

  const warnings: string[] = [];
  if (restaurantIds.length > 1) {
    warnings.push(`Items are from ${restaurantIds.length} restaurants; delivery fee is charged per restaurant.`);
  }
  if (items.some((i) => !i.restaurant_is_open)) {
    warnings.push('One or more items belong to a restaurant that is currently closed.');
  }
  const overUserBudget = total > user.default_budget;
  if (items.length && overUserBudget) {
    warnings.push(`Cart total ₹${total} exceeds your default budget of ₹${user.default_budget}.`);
  }
  const requiresHighValue = requiresHighValueConfirmation(total);
  if (requiresHighValue) {
    warnings.push(`High-value order (> ₹${config.highValueThresholdInr}): explicit second confirmation is required before ordering.`);
  }

  const hashPayload = items
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .sort()
    .join('|');
  const cartHash = crypto.createHash('sha256').update(`${user.id}|${hashPayload}`).digest('hex').slice(0, 24);

  return {
    items,
    item_count: items.reduce((acc, i) => acc + i.quantity, 0),
    restaurant_ids: restaurantIds,
    restaurant_names: restaurantNames,
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: etaMinutes,
    requires_high_value_confirm: requiresHighValue,
    over_user_budget: overUserBudget,
    user_budget: user.default_budget,
    cart_hash: cartHash,
    warnings,
  };
}

export function previewOrder(db: DatabaseSync, user: UserProfile) {
  const cart = viewCart(db, user);
  if (cart.items.length === 0) {
    throw new CommerceError('EMPTY_CART', 'Cannot preview an empty cart. Add at least one dish first.', 400);
  }

  // Re-validate every item before issuing a confirmation token
  for (const item of cart.items) {
    const check = checkDishSafety(
      { id: item.dish_id, name: item.name, veg_type: item.veg_type, jain_friendly: item.jain_friendly, allergens: item.allergens },
      { id: item.restaurant_id, name: item.restaurant_name, is_open: item.restaurant_is_open },
      user,
    );
    if (!check.safe) {
      throw new CommerceError(
        check.violations[0].code,
        `Cannot preview order: ${check.violations.map((v) => v.message).join(' ')}`,
        check.violations[0].code === 'RESTAURANT_CLOSED' ? 409 : 422,
        { guardrail_blocked: true, violations: check.violations },
      );
    }
  }

  const confirmationId = `CNF_${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlSeconds * 1000);

  const summary = {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    ttl_seconds: config.confirmationTtlSeconds,
    delivery_address: user.address,
    city: user.city,
    eta_minutes: cart.eta_minutes,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    requires_high_value_confirm: cart.requires_high_value_confirm,
    over_user_budget: cart.over_user_budget,
    user_budget: user.default_budget,
    warnings: cart.warnings,
    next_step: cart.requires_high_value_confirm
      ? `Ask the user to explicitly confirm this high-value order (₹${cart.total} > ₹${config.highValueThresholdInr}), then call place_order with confirmation_id="${confirmationId}" and confirm_high_value=true.`
      : `Show this summary to the user and wait for explicit confirmation ("yes"), then call place_order with confirmation_id="${confirmationId}".`,
  };

  db.prepare(`
    INSERT INTO order_confirmations (id, user_id, cart_hash, total, requires_high_value_confirm, summary_json, expires_at, used_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    confirmationId,
    user.id,
    cart.cart_hash,
    cart.total,
    cart.requires_high_value_confirm ? 1 : 0,
    JSON.stringify(summary),
    expiresAt.toISOString(),
    now.toISOString(),
  );

  return summary;
}

export function placeOrder(
  db: DatabaseSync,
  user: UserProfile,
  input: { confirmation_id?: string | null; confirm_high_value?: boolean; delivery_note?: string },
): OrderRecord {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id from preview_order.',
      400,
      { guardrail_blocked: true },
    );
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const conf = db
      .prepare('SELECT * FROM order_confirmations WHERE id = ?')
      .get(confirmationId) as Record<string, unknown> | undefined;

    if (!conf) {
      throw new CommerceError(
        'INVALID_CONFIRMATION_ID',
        `Confirmation ID "${confirmationId}" is invalid or does not exist. Call preview_order first.`,
        400,
        { guardrail_blocked: true },
      );
    }

    if (String(conf.user_id) !== user.id) {
      throw new CommerceError(
        'CONFIRMATION_USER_MISMATCH',
        'This confirmation ID belongs to a different user.',
        403,
        { guardrail_blocked: true },
      );
    }

    if (conf.used_at) {
      throw new CommerceError(
        'CONFIRMATION_ALREADY_USED',
        'This confirmation ID has already been used. Call preview_order to get a fresh one.',
        409,
        { guardrail_blocked: true },
      );
    }

    if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
      throw new CommerceError(
        'CONFIRMATION_EXPIRED',
        'This confirmation ID has expired. Call preview_order to generate a new confirmation.',
        410,
        { guardrail_blocked: true },
      );
    }

    const cart = viewCart(db, user);
    if (cart.items.length === 0) {
      throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
    }

    if (cart.cart_hash !== String(conf.cart_hash)) {
      throw new CommerceError(
        'CART_MODIFIED_AFTER_PREVIEW',
        'Your cart changed after preview_order was called. Call preview_order again before placing the order.',
        409,
        { guardrail_blocked: true },
      );
    }

    // Re-validate safety at commit time
    for (const item of cart.items) {
      const check = checkDishSafety(
        { id: item.dish_id, name: item.name, veg_type: item.veg_type, jain_friendly: item.jain_friendly, allergens: item.allergens },
        { id: item.restaurant_id, name: item.restaurant_name, is_open: item.restaurant_is_open },
        user,
      );
      if (!check.safe) {
        throw new CommerceError(
          check.violations[0].code,
          `Order blocked: ${check.violations.map((v) => v.message).join(' ')}`,
          check.violations[0].code === 'RESTAURANT_CLOSED' ? 409 : 422,
          { guardrail_blocked: true, violations: check.violations },
        );
      }
    }

    // M5 HARD GUARDRAIL: Orders above ₹2,000 require explicit second confirmation flag
    if (cart.requires_high_value_confirm && input.confirm_high_value !== true) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `This order total is ₹${cart.total}, which is above ₹${config.highValueThresholdInr}. Please ask the user to explicitly confirm this high-value order, then call place_order with confirm_high_value: true.`,
        409,
        {
          guardrail_blocked: true,
          confirmation_id: confirmationId,
          total: cart.total,
          threshold: config.highValueThresholdInr,
        },
      );
    }

    const now = new Date().toISOString();
    const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const orderItems: OrderItemRecord[] = cart.items.map((i) => ({
      dish_id: i.dish_id,
      restaurant_id: i.restaurant_id,
      restaurant_name: i.restaurant_name,
      name: i.name,
      veg_type: i.veg_type,
      jain_friendly: i.jain_friendly,
      spice_level: i.spice_level,
      allergens: i.allergens,
      unit_price: i.unit_price,
      quantity: i.quantity,
      line_total: i.line_total,
      notes: i.notes,
    }));

    const history: StatusHistoryEntry[] = [
      { status: 'PLACED', at: now, note: STATUS_NOTES.PLACED },
    ];

    // Security invariant: delivery address is ALWAYS pinned to the authenticated user's DB profile,
    // never accepted from untrusted LLM tool arguments or restaurant descriptions.
    const safeDeliveryNote = input.delivery_note
      ? sanitizeUntrustedText(input.delivery_note).sanitized.slice(0, 200)
      : null;

    db.prepare(`
      INSERT INTO orders (
        id, user_id, status, items_json, restaurant_ids_json,
        subtotal, delivery_fee, taxes, total, eta_minutes,
        delivery_address, delivery_note, confirmation_id, status_history_json,
        cancel_reason, created_at, updated_at
      ) VALUES (?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      orderId,
      user.id,
      JSON.stringify(orderItems),
      JSON.stringify(cart.restaurant_ids),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      cart.eta_minutes ?? 30,
      user.address,
      safeDeliveryNote,
      confirmationId,
      JSON.stringify(history),
      now,
      now,
    );

    db.prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ?').run(now, confirmationId);
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);

    db.exec('COMMIT');

    const order = getOrderRecord(db, orderId)!;
    orderEvents.emit('update', order);
    return order;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function rowToOrderRecord(row: Record<string, unknown>): OrderRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    status: String(row.status) as OrderStatus,
    items: JSON.parse(String(row.items_json ?? '[]')) as OrderItemRecord[],
    restaurant_ids: JSON.parse(String(row.restaurant_ids_json ?? '[]')) as string[],
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    delivery_address: String(row.delivery_address),
    delivery_note: row.delivery_note ? String(row.delivery_note) : null,
    confirmation_id: String(row.confirmation_id),
    status_history: JSON.parse(String(row.status_history_json ?? '[]')) as StatusHistoryEntry[],
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function getOrderRecord(db: DatabaseSync, orderId: string): OrderRecord | null {
  const row = db.prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?)').get(orderId.trim()) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToOrderRecord(row) : null;
}

function syncElapsedOrderStatus(db: DatabaseSync, order: OrderRecord): OrderRecord {
  if (config.orderStepIntervalMs <= 0) return order;
  const idx = ORDER_LIFECYCLE.indexOf(order.status);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) return order;

  const elapsedMs = Date.now() - new Date(order.created_at).getTime();
  const targetIdx = Math.min(
    ORDER_LIFECYCLE.length - 1,
    Math.floor(Math.max(0, elapsedMs) / config.orderStepIntervalMs),
  );
  if (targetIdx <= idx) return order;

  const nextHistory: StatusHistoryEntry[] = [...order.status_history];
  const createdMs = new Date(order.created_at).getTime();
  for (let s = idx + 1; s <= targetIdx; s++) {
    const st = ORDER_LIFECYCLE[s];
    const at = new Date(Math.min(Date.now(), createdMs + s * config.orderStepIntervalMs)).toISOString();
    nextHistory.push({ status: st, at, note: STATUS_NOTES[st] });
  }
  const finalStatus = ORDER_LIFECYCLE[targetIdx];
  const updatedAt = nextHistory[nextHistory.length - 1].at;

  db.prepare(`
    UPDATE orders
    SET status = ?, status_history_json = ?, updated_at = ?
    WHERE id = ?
  `).run(finalStatus, JSON.stringify(nextHistory), updatedAt, order.id);

  const updated = getOrderRecord(db, order.id)!;
  orderEvents.emit('update', updated);
  return updated;
}

export function listUserOrders(db: DatabaseSync, user: UserProfile): OrderRecord[] {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id) as Array<Record<string, unknown>>;
  return rows.map((r) => syncElapsedOrderStatus(db, rowToOrderRecord(r)));
}

export function trackOrder(db: DatabaseSync, user: UserProfile, orderId: string): OrderRecord {
  const order = getOrderRecord(db, orderId);
  if (!order) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order "${orderId}" was not found.`, 404);
  }
  if (order.user_id !== user.id) {
    throw new CommerceError('FORBIDDEN', 'You do not have permission to view this order.', 403);
  }
  return syncElapsedOrderStatus(db, order);
}

export function cancelOrder(
  db: DatabaseSync,
  user: UserProfile,
  orderId: string,
  reason?: string,
): OrderRecord {
  const order = trackOrder(db, user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('ALREADY_CANCELLED', `Order ${order.id} is already cancelled.`, 409);
  }
  if (!CANCELLABLE_STATUSES.includes(order.status)) {
    throw new CommerceError(
      'ORDER_NOT_CANCELLABLE',
      `Order ${order.id} cannot be cancelled because it is already ${order.status}.`,
      409,
    );
  }

  const now = new Date().toISOString();
  const safeReason = reason?.trim() || 'Cancelled by customer';
  const nextHistory: StatusHistoryEntry[] = [
    ...order.status_history,
    { status: 'CANCELLED', at: now, note: safeReason },
  ];

  db.prepare(`
    UPDATE orders
    SET status = 'CANCELLED', status_history_json = ?, cancel_reason = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(JSON.stringify(nextHistory), safeReason, now, order.id, user.id);

  const updated = getOrderRecord(db, order.id)!;
  orderEvents.emit('update', updated);
  return updated;
}

export function advanceOrderStatus(db: DatabaseSync, orderId: string): OrderRecord | null {
  const order = getOrderRecord(db, orderId);
  if (!order) return null;
  const idx = ORDER_LIFECYCLE.indexOf(order.status);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) return order;

  const nextStatus = ORDER_LIFECYCLE[idx + 1];
  const now = new Date().toISOString();
  const nextHistory: StatusHistoryEntry[] = [
    ...order.status_history,
    { status: nextStatus, at: now, note: STATUS_NOTES[nextStatus] },
  ];

  db.prepare(`
    UPDATE orders
    SET status = ?, status_history_json = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, JSON.stringify(nextHistory), now, order.id);

  const updated = getOrderRecord(db, order.id)!;
  orderEvents.emit('update', updated);
  return updated;
}

let simulatorTimer: NodeJS.Timeout | null = null;

export function startOrderSimulator(db: DatabaseSync, intervalMs = config.orderStepIntervalMs): void {
  if (simulatorTimer || intervalMs <= 0) return;

  simulatorTimer = setInterval(() => {
    try {
      const cutoff = new Date(Date.now() - intervalMs).toISOString();
      const active = db
        .prepare(`
          SELECT id FROM orders
          WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
            AND updated_at <= ?
        `)
        .all(cutoff) as Array<{ id: string }>;

      for (const row of active) {
        advanceOrderStatus(db, row.id);
      }
    } catch {
      // Keep simulator resilient across transient DB closes during shutdown
    }
  }, Math.max(1000, Math.min(intervalMs, 5000)));
  simulatorTimer.unref?.();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
