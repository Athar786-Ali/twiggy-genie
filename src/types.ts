export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const CANCELLABLE_STATUSES: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING'];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface CartItemView {
  id: number;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  notes: string | null;
}

export interface CartSummary {
  items: CartItemView[];
  item_count: number;
  restaurant_ids: string[];
  restaurant_names: string[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  requires_high_value_confirm: boolean;
  over_user_budget: boolean;
  user_budget: number;
  cart_hash: string;
  warnings: string[];
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface OrderItemRecord {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  notes?: string | null;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  status: OrderStatus;
  items: OrderItemRecord[];
  restaurant_ids: string[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  delivery_note: string | null;
  confirmation_id: string;
  status_history: StatusHistoryEntry[];
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ToolCallTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  is_error: boolean;
  latency_ms: number;
  guardrail_blocked?: boolean;
  injection_detected?: boolean;
}

export const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  moongfali: 'peanut',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
  pistachio: 'tree_nut',
  walnut: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  butter: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  cream: 'dairy',
  ghee: 'dairy',
  doodh: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  mussel: 'shellfish',
  seafood: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replaceAll('-', ' ');
  return ALLERGEN_SYNONYMS[cleaned] ?? cleaned.replaceAll(' ', '_');
}

export function normalizeAllergens(list?: string[] | null): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((a) => normalizeAllergen(String(a))).filter(Boolean))];
}

export function normalizeDiet(raw?: string | null): DietType {
  if (!raw) return 'veg';
  const s = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (s === 'jain') return 'jain';
  if (s === 'eggetarian' || s === 'egg' || s === 'eggitarian' || s === 'ovo') return 'eggetarian';
  if (s === 'nonveg' || s === 'nonvegetarian' || s === 'meat' || s === 'omnivore') return 'nonveg';
  return 'veg';
}
