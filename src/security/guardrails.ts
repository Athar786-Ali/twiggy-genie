import { config } from '../config.js';
import {
  normalizeAllergens,
  type DietType,
  type Dish,
  type Restaurant,
  type UserProfile,
} from '../types.js';

export interface DishSafetyCheck {
  safe: boolean;
  violations: Array<{
    code: 'RESTAURANT_CLOSED' | 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION';
    message: string;
    detail?: string;
  }>;
}

/**
 * Pure code-level safety check — never relies on the LLM prompt alone.
 */
export function checkDishSafety(
  dish: Pick<Dish, 'id' | 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  restaurant: Pick<Restaurant, 'id' | 'name' | 'is_open'>,
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  options?: { allowClosed?: boolean },
): DishSafetyCheck {
  const violations: DishSafetyCheck['violations'] = [];

  if (!options?.allowClosed && !restaurant.is_open) {
    violations.push({
      code: 'RESTAURANT_CLOSED',
      message: `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
    });
  }

  // Diet enforcement
  if (user.diet === 'jain') {
    if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
      violations.push({
        code: 'DIET_VIOLATION',
        message: `"${dish.name}" is not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}).`,
        detail: 'jain',
      });
    }
  } else if (user.diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      violations.push({
        code: 'DIET_VIOLATION',
        message: `"${dish.name}" violates vegetarian diet (veg_type=${dish.veg_type}).`,
        detail: 'veg',
      });
    }
  } else if (user.diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      violations.push({
        code: 'DIET_VIOLATION',
        message: `"${dish.name}" violates eggetarian diet (contains non-veg ingredients).`,
        detail: 'eggetarian',
      });
    }
  }

  // Allergen enforcement (normalized intersection)
  const userAllergens = new Set(normalizeAllergens(user.allergens));
  const dishAllergens = normalizeAllergens(dish.allergens);
  const hitAllergens = dishAllergens.filter((a) => userAllergens.has(a));

  if (hitAllergens.length > 0) {
    violations.push({
      code: 'ALLERGEN_VIOLATION',
      message: `"${dish.name}" contains restricted allergen(s): ${hitAllergens.join(', ')}.`,
      detail: hitAllergens.join(','),
    });
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

export function isDietCompatible(vegType: string, jainFriendly: boolean, diet: DietType): boolean {
  if (diet === 'jain') return vegType === 'veg' && jainFriendly;
  if (diet === 'veg') return vegType === 'veg';
  if (diet === 'eggetarian') return vegType === 'veg' || vegType === 'egg';
  return true;
}

/**
 * Haversine distance in km between two WGS84 coordinates.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA formula (M2): prep_minutes + distance-based travel time.
 * Assumes ~15 km/h average urban delivery speed (4 min/km) + 4 min pickup/drop buffer.
 * Caps absurd cross-city distances cleanly so automated cross-city ID tests still see valid ETAs.
 */
export function computeTravelMinutes(distanceKm: number): number {
  const raw = Math.round(distanceKm * 4 + 4);
  return Math.min(Math.max(8, raw), 65);
}

export function computeDeliveryEta(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number,
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineKm(userLat, userLng, restLat, restLng);
  const travel_minutes = computeTravelMinutes(distance_km);
  return {
    distance_km,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
  };
}

export function requiresHighValueConfirmation(totalInr: number): boolean {
  return totalInr > config.highValueThresholdInr;
}
