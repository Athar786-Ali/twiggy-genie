import type { DatabaseSync } from 'node:sqlite';
import { normalizeAllergens, type OrderItemRecord, type UserProfile, type VegType } from '../types.js';
import { checkDishSafety, computeDeliveryEta } from '../security/guardrails.js';

interface WeatherContext {
  condition: string;
  temp_c: number;
  label: string;
  preferred_cuisines: string[];
  preferred_spice_min?: number;
}

function getCityWeatherContext(city: string): WeatherContext {
  const hour = new Date().getHours();
  const baseByCity: Record<string, { condition: string; temp_c: number }> = {
    Bengaluru: { condition: 'breezy_rain', temp_c: 22 },
    Mumbai: { condition: 'humid_rain', temp_c: 28 },
    Delhi: { condition: 'cool_evening', temp_c: 19 },
    Hyderabad: { condition: 'warm', temp_c: 29 },
    Chennai: { condition: 'coastal_warm', temp_c: 31 },
    Pune: { condition: 'pleasant', temp_c: 24 },
  };
  const weather = baseByCity[city] ?? { condition: 'pleasant', temp_c: 25 };

  if (hour >= 6 && hour < 11) {
    return { ...weather, label: 'Morning Breakfast', preferred_cuisines: ['South Indian', 'Healthy', 'Street Food'] };
  }
  if (hour >= 11 && hour < 16) {
    return { ...weather, label: 'Lunch Cravings', preferred_cuisines: ['Biryani', 'North Indian', 'Healthy'] };
  }
  if (hour >= 16 && hour < 19) {
    return {
      ...weather,
      label: weather.condition.includes('rain') ? 'Rainy Evening Chai & Snacks' : 'Evening Bites',
      preferred_cuisines: ['Street Food', 'South Indian', 'Chinese'],
      preferred_spice_min: weather.condition.includes('rain') ? 2 : 0,
    };
  }
  if (hour >= 19 && hour < 22) {
    return { ...weather, label: 'Dinner Favorites', preferred_cuisines: ['North Indian', 'Biryani', 'Chinese', 'Seafood'] };
  }
  return { ...weather, label: 'Late-Night Comfort', preferred_cuisines: ['Desserts', 'Biryani', 'Street Food'] };
}

export function getSuggestions(db: DatabaseSync, user: UserProfile) {
  // G2: Preference memory from past delivered/placed orders ("Your usual from ...")
  const pastOrders = db
    .prepare(`SELECT items_json, created_at FROM orders WHERE user_id = ? AND status != 'CANCELLED' ORDER BY created_at DESC LIMIT 20`)
    .all(user.id) as Array<{ items_json: string; created_at: string }>;

  const dishStats = new Map<
    string,
    { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; count: number; price: number }
  >();

  for (const row of pastOrders) {
    const items = JSON.parse(row.items_json) as OrderItemRecord[];
    for (const item of items) {
      const prev = dishStats.get(item.dish_id);
      if (prev) {
        prev.count += item.quantity;
      } else {
        dishStats.set(item.dish_id, {
          dish_id: item.dish_id,
          name: item.name,
          restaurant_id: item.restaurant_id,
          restaurant_name: item.restaurant_name,
          count: item.quantity,
          price: item.unit_price,
        });
      }
    }
  }

  const usuals = [...dishStats.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((u) => ({
      ...u,
      prompt: `Order my usual: ${u.name} from ${u.restaurant_name}`,
    }));

  // Bonus: Time-of-day + city weather contextual safe suggestions
  const context = getCityWeatherContext(user.city);
  const candidates = db
    .prepare(`
      SELECT d.*, r.name AS restaurant_name, r.cuisine, r.is_open, r.lat, r.lng
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.is_open = 1 AND LOWER(r.city) = LOWER(?) AND d.price <= ?
      ORDER BY d.rating DESC, d.prep_minutes ASC
      LIMIT 150
    `)
    .all(user.city, Math.max(user.default_budget, 300)) as Array<Record<string, unknown>>;

  const picks: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    price: number;
    spice_level: number;
    veg_type: VegType;
    jain_friendly: boolean;
    eta_minutes: number;
    rating: number;
    reason: string;
  }> = [];

  for (const c of candidates) {
    const cuisine = String(c.cuisine);
    if (!context.preferred_cuisines.includes(cuisine)) continue;
    const spice = Number(c.spice_level);
    if (context.preferred_spice_min && spice < context.preferred_spice_min) continue;
    const allergens = normalizeAllergens(JSON.parse(String(c.allergens_json ?? '[]')) as string[]);
    const check = checkDishSafety(
      {
        id: String(c.id),
        name: String(c.name),
        veg_type: String(c.veg_type) as VegType,
        jain_friendly: Boolean(c.jain_friendly),
        allergens,
      },
      { id: String(c.restaurant_id), name: String(c.restaurant_name), is_open: Boolean(c.is_open) },
      user,
    );
    if (!check.safe) continue;
    const eta = computeDeliveryEta(Number(c.prep_minutes), user.lat, user.lng, Number(c.lat), Number(c.lng));
    picks.push({
      dish_id: String(c.id),
      name: String(c.name),
      restaurant_id: String(c.restaurant_id),
      restaurant_name: String(c.restaurant_name),
      cuisine,
      price: Number(c.price),
      spice_level: spice,
      veg_type: String(c.veg_type) as VegType,
      jain_friendly: Boolean(c.jain_friendly),
      eta_minutes: eta.eta_minutes,
      rating: Number(c.rating),
      reason: `${context.label} · ${context.temp_c}°C in ${user.city}`,
    });
    if (picks.length >= 4) break;
  }

  return {
    usuals,
    context: {
      city: user.city,
      label: context.label,
      weather_condition: context.condition,
      temp_c: context.temp_c,
      source: 'simulated_city_weather',
    },
    contextual_picks: picks,
  };
}
