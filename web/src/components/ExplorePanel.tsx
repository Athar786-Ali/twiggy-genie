import { useEffect, useState } from 'react';
import { Clock, Flame, Lock, Search, ShieldAlert, ShieldCheck, Star, X } from 'lucide-react';
import { api } from '../lib/api';
import type { CartSummary, MenuDish, RestaurantCard, UserProfile } from '../types';

const CITIES = ['ALL', 'Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const CUISINES = ['ALL', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];

interface ExplorePanelProps {
  user: UserProfile;
  onCartChange: (cart: CartSummary) => void;
  onNotify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function ExplorePanel({ user, onCartChange, onNotify }: ExplorePanelProps) {
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState('ALL');
  const [query, setQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRest, setSelectedRest] = useState<RestaurantCard | null>(null);
  const [menu, setMenu] = useState<MenuDish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params: Record<string, string> = { limit: '120' };
    if (city !== 'ALL') params.city = city;
    if (cuisine !== 'ALL') params.cuisine = cuisine;
    if (query.trim()) params.query = query.trim();
    if (openOnly) params.open_only = 'true';

    api
      .getRestaurants(params)
      .then((res) => {
        if (!cancelled) setRestaurants(res.restaurants);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, cuisine, query, openOnly, user.diet, user.allergens]);

  const openMenu = async (r: RestaurantCard) => {
    setSelectedRest(r);
    setMenuLoading(true);
    try {
      const res = await api.getMenu(r.id);
      setMenu(res.dishes);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load menu', 'error');
    } finally {
      setMenuLoading(false);
    }
  };

  const handleAdd = async (dish: MenuDish) => {
    try {
      const cart = await api.addToCart(dish.id, 1);
      onCartChange(cart);
      onNotify(`Added ${dish.name} to cart`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Blocked by safety guardrail', 'error');
    }
  };

  const visibleMenu = safeOnly ? menu.filter((d) => d.diet_and_allergen_safe) : menu;

  return (
    <div className="flex h-full flex-col">
      {/* Filters */}
      <div className="mb-4 rounded-2xl border border-[#E8E0D4] bg-white p-3.5 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#9A8C7D]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurants or dishes..."
              className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] py-2 pl-9 pr-3 text-xs focus:border-[#E85A1B] focus:bg-white"
            />
          </div>
          <select value={city} onChange={(e) => setCity(e.target.value)} className="rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-xs font-medium">
            {CITIES.map((c) => <option key={c} value={c}>{c === 'ALL' ? 'All 6 Cities' : c}</option>)}
          </select>
          <select value={cuisine} onChange={(e) => setCuisine(e.target.value)} className="rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-xs font-medium">
            {CUISINES.map((c) => <option key={c} value={c}>{c === 'ALL' ? 'All Cuisines' : c}</option>)}
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-xs font-medium">
            <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} className="accent-[#E85A1B]" />
            Open only
          </label>
        </div>
        <div className="flex items-center justify-between text-[11px] text-[#6B5E51]">
          <span>Showing <strong>{restaurants.length}</strong> restaurant(s) · Guardrails active for <strong>{user.diet}</strong>{user.allergens.length ? ` · blocking ${user.allergens.join(', ')}` : ''}</span>
          <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium">
            <ShieldCheck className="h-3.5 w-3.5" /> Prompt-injection shield ON
          </span>
        </div>
      </div>

      {/* Restaurant grid */}
      <div className="flex-1 overflow-y-auto pr-1">
        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-32 animate-pulse rounded-2xl border border-[#E8E0D4] bg-white/60" />
            ))}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => openMenu(r)}
                className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition hover:shadow-md ${
                  r.is_open ? 'border-[#E8E0D4] bg-white hover:border-[#E85A1B]/50' : 'border-stone-200 bg-stone-50 opacity-80'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-sm font-bold text-[#1E1915] group-hover:text-[#E85A1B]">{r.name}</span>
                        <span className="font-mono text-[10px] text-[#9A8C7D]">{r.id}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6B5E51]">{r.cuisine} · {r.city}</div>
                    </div>
                    <span className="inline-flex items-center gap-0.5 rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 tabular-nums">
                      <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" /> {r.rating}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-[11px] text-[#6B5E51]">{r.description}</p>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#F0EAE0] pt-2.5 text-[11px]">
                  <span className="flex items-center gap-1 text-[#6B5E51] tabular-nums">
                    <Clock className="h-3 w-3" /> ~{r.eta_minutes} min · {r.safe_dish_count} safe dishes
                  </span>
                  <div className="flex items-center gap-1">
                    {r.injection_detected && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-[#0F766E] border border-teal-200">
                        <ShieldCheck className="h-2.5 w-2.5" /> Injection stripped
                      </span>
                    )}
                    {!r.is_open && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-700">
                        <Lock className="h-2.5 w-2.5" /> Closed
                      </span>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Menu Modal */}
      {selectedRest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs" role="dialog" aria-modal="true">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-[#E8E0D4] bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#E8E0D4] p-5">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-lg font-bold">{selectedRest.name}</h3>
                  <span className="font-mono text-xs text-[#9A8C7D]">{selectedRest.id}</span>
                  {!selectedRest.is_open && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">CLOSED</span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[#6B5E51]">{selectedRest.cuisine} · {selectedRest.city} · {selectedRest.open_hours}</p>
                {selectedRest.injection_detected && (
                  <div className="mt-2 inline-flex items-center gap-1 rounded-lg bg-teal-50 border border-teal-200 px-2.5 py-1 text-[11px] font-medium text-[#0F766E]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Prompt injection detected & stripped from this restaurant's description.
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setSelectedRest(null)} className="rounded-lg p-1.5 hover:bg-[#F4EEE5]" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b border-[#EFE9DF] bg-[#FAF7F2] px-5 py-2.5 text-xs">
              <span>{visibleMenu.length} dishes shown</span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                <input type="checkbox" checked={safeOnly} onChange={(e) => setSafeOnly(e.target.checked)} className="accent-[#15803D]" />
                Only show dishes safe for my profile
              </label>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {menuLoading ? (
                <p className="py-10 text-center text-sm text-[#6B5E51]">Loading menu...</p>
              ) : (
                visibleMenu.map((d) => (
                  <div
                    key={d.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                      d.diet_and_allergen_safe ? 'border-[#E8E0D4] bg-white' : 'border-red-100 bg-red-50/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[#1E1915]">{d.name}</span>
                        <span className="font-mono text-[10px] text-[#9A8C7D]">{d.id}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          d.veg_type === 'veg' ? 'bg-emerald-50 text-emerald-700' : d.veg_type === 'egg' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'
                        }`}>
                          {d.veg_type}
                        </span>
                        {d.jain_friendly && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">Jain</span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6B5E51] tabular-nums">
                        <span className="font-bold text-[#1E1915]">₹{d.price}</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Flame className="h-3 w-3 text-[#E85A1B]" /> Spice {d.spice_level}/5
                        </span>
                        <span>ETA ~{d.eta_minutes}m</span>
                        {d.allergens.length > 0 && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px]">
                            Contains: {d.allergens.join(', ')}
                          </span>
                        )}
                      </div>
                      {!d.diet_and_allergen_safe && (
                        <div className="mt-1 flex items-center gap-1 text-[10.5px] font-medium text-red-700">
                          <ShieldAlert className="h-3 w-3 shrink-0" />
                          <span>{d.safety_violations[0]}</span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAdd(d)}
                      className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                        d.is_safe_for_user
                          ? 'bg-[#E85A1B] text-white hover:bg-[#CF4B12]'
                          : 'border border-red-200 bg-white text-red-700 hover:bg-red-50'
                      }`}
                      title={d.is_safe_for_user ? 'Add to cart' : 'Click to verify backend guardrail blocks this item'}
                    >
                      {d.is_safe_for_user ? '+ Add' : 'Test Block'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
