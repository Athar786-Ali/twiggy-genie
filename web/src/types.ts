export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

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

export interface CartItem {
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
  items: CartItem[];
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

export interface PreviewSummary {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  delivery_address: string;
  city: string;
  eta_minutes: number | null;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface OrderRecord {
  id: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    restaurant_id: string;
    restaurant_name: string;
    name: string;
    veg_type: VegType;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  status_history: Array<{ status: OrderStatus; at: string; note: string }>;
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

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_calls?: ToolCallTrace[];
  pending_confirmation_id?: string | null;
  pending_high_value?: boolean;
  order_placed_id?: string;
  provider?: string;
  latency_ms?: number;
  cost_usd?: number;
  streaming?: boolean;
}

export interface RestaurantCard {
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
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  is_safe_for_user: boolean;
  diet_and_allergen_safe: boolean;
  safety_violations: string[];
}

export interface SuggestionsData {
  usuals: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    count: number;
    price: number;
    prompt: string;
  }>;
  context: {
    city: string;
    label: string;
    weather_condition: string;
    temp_c: number;
    source: string;
  };
  contextual_picks: Array<{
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
  }>;
}

export interface GroupOrder {
  code: string;
  title: string;
  host_name: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  status: string;
  items: Array<{
    id: number;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    restaurant_name: string;
    veg_type: VegType;
    unit_price: number;
    quantity: number;
    line_total: number;
    diet_note: string | null;
  }>;
  subtotal: number;
  participants: string[];
}
