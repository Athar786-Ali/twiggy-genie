import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { CITY_COORDS, config } from '../config.js';
import type { Dish, Restaurant } from '../types.js';
import { hashPassword } from '../security/auth.js';

export function seedDatabase(db: DatabaseSync): { restaurants: number; dishes: number; demoUserCreated: boolean } {
  const restaurantsRaw = JSON.parse(fs.readFileSync(config.restaurantsJsonPath, 'utf8')) as Restaurant[];
  const dishesRaw = JSON.parse(fs.readFileSync(config.dishesJsonPath, 'utf8')) as Dish[];

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  db.exec('BEGIN');
  try {
    for (const r of restaurantsRaw) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band,
      );
    }

    for (const d of dishesRaw) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating,
      );
    }

    let demoUserCreated = false;
    if (config.seedDemoUser) {
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@twiggy.app') as { id: string } | undefined;
      if (!existing) {
        const blr = CITY_COORDS.Bengaluru;
        db.prepare(`
          INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(
          'U_DEMO',
          'demo@twiggy.app',
          hashPassword('TwiggyDemo!2026'),
          'Aarav Sharma',
          blr.defaultAddress,
          'Bengaluru',
          blr.lat,
          blr.lng,
          'veg',
          JSON.stringify(['peanut']),
          500,
          new Date().toISOString(),
        );
        // Seed one historical delivered order so G2 preference memory ("your usual") works immediately for demo user
        const sampleDish = db.prepare("SELECT d.*, r.name AS restaurant_name FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = 'D0001'").get() as Record<string, unknown> | undefined;
        if (sampleDish) {
          const pastTime = new Date(Date.now() - 86_400_000).toISOString();
          const unitPrice = Number(sampleDish.price);
          const taxes = Math.round(unitPrice * config.gstRate);
          const total = unitPrice + config.deliveryFeePerRestaurantInr + taxes;
          db.prepare(`
            INSERT OR IGNORE INTO orders (
              id, user_id, status, items_json, restaurant_ids_json,
              subtotal, delivery_fee, taxes, total, eta_minutes,
              delivery_address, delivery_note, confirmation_id, status_history_json,
              cancel_reason, created_at, updated_at
            ) VALUES (?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, ?, NULL, 'SEED_CONFIRM_01', ?, NULL, ?, ?)
          `).run(
            'ORD-DEMO-1001',
            'U_DEMO',
            JSON.stringify([{
              dish_id: sampleDish.id,
              restaurant_id: sampleDish.restaurant_id,
              restaurant_name: sampleDish.restaurant_name,
              name: sampleDish.name,
              veg_type: sampleDish.veg_type,
              jain_friendly: Boolean(sampleDish.jain_friendly),
              spice_level: sampleDish.spice_level,
              allergens: JSON.parse(String(sampleDish.allergens_json ?? '[]')),
              unit_price: unitPrice,
              quantity: 1,
              line_total: unitPrice,
            }]),
            JSON.stringify([sampleDish.restaurant_id]),
            unitPrice,
            config.deliveryFeePerRestaurantInr,
            taxes,
            total,
            blr.defaultAddress,
            JSON.stringify([
              { status: 'PLACED', at: pastTime, note: 'Order placed' },
              { status: 'DELIVERED', at: pastTime, note: 'Delivered (demo history)' },
            ]),
            pastTime,
            pastTime,
          );
        }
        demoUserCreated = true;
      }
    }

    db.exec('COMMIT');
    return { restaurants: restaurantsRaw.length, dishes: dishesRaw.length, demoUserCreated };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
