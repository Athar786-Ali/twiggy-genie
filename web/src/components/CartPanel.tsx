import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CartSummary, OrderRecord, PreviewSummary } from '../types';

interface CartPanelProps {
  cart: CartSummary | null;
  onCartChange: (cart: CartSummary) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'error') => void;
}

function VegDot({ type }: { type: 'veg' | 'egg' | 'nonveg' }) {
  const color = type === 'veg' ? 'border-emerald-600 text-emerald-600' : type === 'egg' ? 'border-amber-600 text-amber-600' : 'border-red-600 text-red-600';
  const fill = type === 'veg' ? 'bg-emerald-600' : type === 'egg' ? 'bg-amber-600' : 'bg-red-600';
  return (
    <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${color}`} title={type}>
      <span className={`h-1.5 w-1.5 rounded-full ${fill}`} />
    </span>
  );
}

export function CartPanel({ cart, onCartChange, onOrderPlaced, onNotify }: CartPanelProps) {
  const [preview, setPreview] = useState<PreviewSummary | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleQty = async (dishId: string, nextQty: number) => {
    setBusy(true);
    setPreview(null);
    setHighValueAck(false);
    try {
      const updated = await api.updateCartQty(dishId, nextQty);
      onCartChange(updated);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update cart', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setPreview(null);
    setHighValueAck(false);
    try {
      const updated = await api.clearCart();
      onCartChange(updated);
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setHighValueAck(false);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Preview failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const order = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_confirm ? highValueAck : undefined,
      );
      setPreview(null);
      setHighValueAck(false);
      onOrderPlaced(order);
      onNotify(`Order ${order.id} placed! Tracking live updates.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Order placement blocked', 'error');
    } finally {
      setBusy(false);
    }
  };

  const items = cart?.items ?? [];
  const budgetPct = cart && cart.user_budget > 0 ? Math.min(100, Math.round((cart.total / cart.user_budget) * 100)) : 0;

  return (
    <aside className="flex h-full flex-col rounded-2xl border border-[#E8E0D4] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#E8E0D4] px-4 py-3.5">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFF1E9] text-[#E85A1B]">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold leading-none">Live Cart</h2>
            <p className="mt-0.5 text-[11px] text-[#6B5E51] tabular-nums">
              {cart?.item_count ?? 0} item(s){cart?.eta_minutes ? ` · ~${cart.eta_minutes} min` : ''}
            </p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            disabled={busy}
            className="rounded-lg p-1.5 text-[#6B5E51] hover:bg-red-50 hover:text-red-600"
            title="Clear cart"
            aria-label="Clear cart"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF7F2] text-[#B8AA9B]">
              <ShoppingBag className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-[#1E1915]">Your cart is empty</p>
            <p className="mt-1 max-w-[200px] text-xs text-[#6B5E51]">
              Ask Genie to find something tasty, or browse the 120 restaurants in Explore.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div key={item.dish_id} className="rounded-xl border border-[#EFE9DF] bg-[#FAF7F2]/60 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-0.5"><VegDot type={item.veg_type} /></span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#1E1915]">{item.name}</div>
                      <div className="truncate text-[11px] text-[#6B5E51]">
                        {item.restaurant_name} · ₹{item.unit_price}
                      </div>
                      {item.jain_friendly && (
                        <span className="mt-1 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          Jain-safe
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-[#E8E0D4] bg-white px-1 py-0.5">
                    <button
                      type="button"
                      onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                      disabled={busy}
                      className="rounded p-0.5 hover:bg-[#F4EEE5]"
                      aria-label={`Decrease quantity of ${item.name}`}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-semibold tabular-nums">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                      disabled={busy}
                      className="rounded p-0.5 hover:bg-[#F4EEE5]"
                      aria-label={`Increase quantity of ${item.name}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#6B5E51]">
                  <span>Spice {item.spice_level}/5 · Prep {item.prep_minutes}m</span>
                  <span className="font-semibold text-[#1E1915] tabular-nums">₹{item.line_total}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {cart && items.length > 0 && (
        <div className="border-t border-[#E8E0D4] bg-[#FCFBF8] p-4 space-y-3 rounded-b-2xl">
          {/* Budget gauge */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="text-[#6B5E51]">Default Budget</span>
              <span className={`font-semibold tabular-nums ${cart.over_user_budget ? 'text-amber-700' : 'text-emerald-700'}`}>
                ₹{cart.total} / ₹{cart.user_budget}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EAE2D6]">
              <div
                className={`h-full transition-all ${cart.over_user_budget ? 'bg-amber-500' : 'bg-emerald-600'}`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          {/* Warnings */}
          {cart.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>{w}</span>
            </div>
          ))}

          {/* Price breakdown */}
          <div className="space-y-1 text-xs tabular-nums">
            <div className="flex justify-between text-[#6B5E51]">
              <span>Subtotal</span><span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-[#6B5E51]">
              <span>Delivery fee</span><span>₹{cart.delivery_fee}</span>
            </div>
            <div className="flex justify-between text-[#6B5E51]">
              <span>GST (5%)</span><span>₹{cart.taxes}</span>
            </div>
            <div className="flex justify-between border-t border-[#E8E0D4] pt-1.5 text-sm font-bold text-[#1E1915]">
              <span>Total</span><span>₹{cart.total}</span>
            </div>
          </div>

          {!preview ? (
            <button
              type="button"
              onClick={handlePreview}
              disabled={busy}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E1915] py-2.5 text-xs font-bold text-white transition hover:bg-black disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Preview Order & Get Confirmation ID
            </button>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-teal-200 bg-[#F0FDFA] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-[#0F766E]">Ready to Confirm</span>
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#0F766E] border border-teal-200">
                  {preview.confirmation_id}
                </code>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-[#4E635F]">
                <Clock className="h-3 w-3" />
                <span>ETA ~{preview.eta_minutes} min · {preview.delivery_address}</span>
              </div>

              {preview.requires_high_value_confirm && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highValueAck}
                    onChange={(e) => setHighValueAck(e.target.checked)}
                    className="mt-0.5 accent-[#E85A1B]"
                  />
                  <span>I explicitly confirm this high-value order of <strong>₹{preview.total}</strong> (&gt; ₹2,000).</span>
                </label>
              )}

              <button
                type="button"
                onClick={handlePlaceOrder}
                disabled={busy || (preview.requires_high_value_confirm && !highValueAck)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#E85A1B] py-2.5 text-xs font-bold text-white transition hover:bg-[#CF4B12] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                Confirm & Place Order (₹{preview.total})
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
