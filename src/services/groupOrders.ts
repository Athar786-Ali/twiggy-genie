import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { UserProfile, VegType } from '../types.js';
import { addToCart, CommerceError, viewCart } from './commerce.js';

export function createGroupOrder(
  db: DatabaseSync,
  host: UserProfile,
  input: { title?: string; restaurant_id?: string },
) {
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const title = input.title?.trim() || `${host.name.split(' ')[0]}'s Group Order`;
  const now = new Date().toISOString();
  let restaurantId: string | null = null;
  if (input.restaurant_id) {
    const rest = db
      .prepare('SELECT id, is_open FROM restaurants WHERE UPPER(id) = UPPER(?)')
      .get(input.restaurant_id) as { id: string; is_open: number } | undefined;
    if (!rest) throw new CommerceError('RESTAURANT_NOT_FOUND', 'Restaurant not found', 404);
    if (!rest.is_open) throw new CommerceError('RESTAURANT_CLOSED', 'Restaurant is currently closed', 409);
    restaurantId = rest.id;
  }

  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, title, city, restaurant_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'OPEN', ?)
  `).run(code, host.id, title, host.city, restaurantId, now);

  return getGroupOrder(db, code);
}

export function getGroupOrder(db: DatabaseSync, code: string) {
  const group = db
    .prepare(`
      SELECT g.*, u.name AS host_name, r.name AS restaurant_name
      FROM group_orders g
      JOIN users u ON u.id = g.host_user_id
      LEFT JOIN restaurants r ON r.id = g.restaurant_id
      WHERE UPPER(g.code) = UPPER(?)
    `)
    .get(code.trim()) as Record<string, unknown> | undefined;

  if (!group) {
    throw new CommerceError('GROUP_NOT_FOUND', `Group order "${code}" not found.`, 404);
  }

  const items = db
    .prepare(`
      SELECT gi.*, d.name AS dish_name, d.price, d.veg_type, d.jain_friendly, r.name AS restaurant_name, r.id AS restaurant_id
      FROM group_order_items gi
      JOIN dishes d ON d.id = gi.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE gi.group_code = ?
      ORDER BY gi.id ASC
    `)
    .all(String(group.code)) as Array<Record<string, unknown>>;

  const formatted = items.map((i) => ({
    id: Number(i.id),
    participant_name: String(i.participant_name),
    dish_id: String(i.dish_id),
    dish_name: String(i.dish_name),
    restaurant_id: String(i.restaurant_id),
    restaurant_name: String(i.restaurant_name),
    veg_type: String(i.veg_type) as VegType,
    jain_friendly: Boolean(i.jain_friendly),
    unit_price: Number(i.price),
    quantity: Number(i.quantity),
    line_total: Number(i.price) * Number(i.quantity),
    diet_note: i.diet_note ? String(i.diet_note) : null,
  }));

  const subtotal = formatted.reduce((acc, i) => acc + i.line_total, 0);

  return {
    code: String(group.code),
    title: String(group.title),
    host_name: String(group.host_name),
    city: String(group.city),
    restaurant_id: group.restaurant_id ? String(group.restaurant_id) : null,
    restaurant_name: group.restaurant_name ? String(group.restaurant_name) : null,
    status: String(group.status),
    order_id: group.order_id ? String(group.order_id) : null,
    items: formatted,
    subtotal,
    participants: [...new Set(formatted.map((i) => i.participant_name))],
    created_at: String(group.created_at),
  };
}

export function addGroupOrderItem(
  db: DatabaseSync,
  code: string,
  input: { participant_name: string; dish_id: string; quantity?: number; diet_note?: string },
) {
  const group = getGroupOrder(db, code);
  if (group.status !== 'OPEN') {
    throw new CommerceError('GROUP_CLOSED', 'This group order is already closed.', 409);
  }
  const dish = db
    .prepare('SELECT d.id, r.is_open FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE UPPER(d.id) = UPPER(?)')
    .get(input.dish_id.trim()) as { id: string; is_open: number } | undefined;
  if (!dish) throw new CommerceError('DISH_NOT_FOUND', `Dish "${input.dish_id}" not found.`, 404);
  if (!dish.is_open) throw new CommerceError('RESTAURANT_CLOSED', 'That restaurant is currently closed.', 409);

  const qty = Math.min(Math.max(Math.round(input.quantity ?? 1), 1), 20);
  db.prepare(`
    INSERT INTO group_order_items (group_code, participant_name, dish_id, quantity, diet_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    group.code,
    input.participant_name.trim().slice(0, 40) || 'Friend',
    dish.id,
    qty,
    input.diet_note?.trim().slice(0, 80) || null,
    new Date().toISOString(),
  );

  return getGroupOrder(db, group.code);
}

export function loadGroupOrderIntoHostCart(db: DatabaseSync, host: UserProfile, code: string) {
  const group = db
    .prepare('SELECT * FROM group_orders WHERE UPPER(code) = UPPER(?)')
    .get(code.trim()) as Record<string, unknown> | undefined;
  if (!group) throw new CommerceError('GROUP_NOT_FOUND', 'Group order not found.', 404);
  if (String(group.host_user_id) !== host.id) {
    throw new CommerceError('FORBIDDEN', 'Only the group host can import this group order to cart.', 403);
  }
  const details = getGroupOrder(db, String(group.code));
  const added: string[] = [];
  const skipped: Array<{ dish_id: string; name: string; reason: string }> = [];

  for (const item of details.items) {
    try {
      addToCart(db, host, item.dish_id, item.quantity, `For ${item.participant_name}`);
      added.push(`${item.quantity}x ${item.dish_name} (${item.participant_name})`);
    } catch (err) {
      skipped.push({
        dish_id: item.dish_id,
        name: item.dish_name,
        reason: err instanceof Error ? err.message : 'Blocked by safety guardrail',
      });
    }
  }

  return {
    group: details,
    added,
    skipped,
    cart: viewCart(db, host),
  };
}
