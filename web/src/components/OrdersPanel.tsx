import { CheckCircle2, FastForward, Package, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import type { OrderRecord, OrderStatus } from '../types';

const STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

interface OrdersPanelProps {
  orders: OrderRecord[];
  onRefresh: (updated: OrderRecord) => void;
  onNotify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function OrdersPanel({ orders, onRefresh, onNotify }: OrdersPanelProps) {
  const handleCancel = async (orderId: string) => {
    try {
      const updated = await api.cancelOrder(orderId);
      onRefresh(updated);
      onNotify(`Order ${orderId} cancelled`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cannot cancel order', 'error');
    }
  };

  const handleAdvance = async (orderId: string) => {
    try {
      const updated = await api.advanceOrder(orderId);
      onRefresh(updated);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to advance', 'error');
    }
  };

  if (orders.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-[#E8E0D4] bg-white p-10 text-center">
        <Package className="mb-3 h-10 w-10 text-[#B8AA9B]" />
        <h3 className="font-display text-base font-bold">No orders yet</h3>
        <p className="mt-1 max-w-sm text-xs text-[#6B5E51]">
          Place an order through Genie chat or your cart to watch real-time SSE tracking move from PLACED → DELIVERED.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto space-y-4 pr-1">
      {orders.map((order) => {
        const isCancelled = order.status === 'CANCELLED';
        const isDelivered = order.status === 'DELIVERED';
        const currentIdx = STEPS.indexOf(order.status);
        const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status);

        return (
          <div key={order.id} className="rounded-2xl border border-[#E8E0D4] bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-[#1E1915]">{order.id}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      isCancelled
                        ? 'bg-red-100 text-red-700'
                        : isDelivered
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-[#FFF1E9] text-[#E85A1B]'
                    }`}
                  >
                    {order.status.replaceAll('_', ' ')}
                  </span>
                  {!isCancelled && !isDelivered && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-700">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" />
                      SSE Live
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[#6B5E51]">
                  {order.delivery_address} · ETA ~{order.eta_minutes} min
                </p>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-display text-base font-extrabold">₹{order.total}</div>
                <div className="text-[10.5px] text-[#6B5E51]">{order.items.reduce((a, i) => a + i.quantity, 0)} item(s)</div>
              </div>
            </div>

            {!isCancelled && (
              <div className="mt-4 flex items-center justify-between gap-1">
                {STEPS.map((step, idx) => {
                  const done = idx <= currentIdx;
                  return (
                    <div key={step} className="flex flex-1 flex-col items-center">
                      <div className="flex w-full items-center">
                        <div className={`h-1 flex-1 ${idx === 0 ? 'invisible' : idx <= currentIdx ? 'bg-[#E85A1B]' : 'bg-[#EAE2D6]'}`} />
                        <div
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                            done ? 'border-[#E85A1B] bg-[#E85A1B] text-white' : 'border-[#D7CDC0] bg-white text-[#9A8C7D]'
                          }`}
                        >
                          {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <span className="text-[10px] font-bold">{idx + 1}</span>}
                        </div>
                        <div className={`h-1 flex-1 ${idx === STEPS.length - 1 ? 'invisible' : idx < currentIdx ? 'bg-[#E85A1B]' : 'bg-[#EAE2D6]'}`} />
                      </div>
                      <span className={`mt-1 text-center text-[9.5px] font-semibold ${done ? 'text-[#1E1915]' : 'text-[#9A8C7D]'}`}>
                        {step.replaceAll('_', ' ')}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-4 rounded-xl bg-[#FAF7F2] p-3 text-xs space-y-1">
              {order.items.map((item, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>{item.quantity}× {item.name} <span className="text-[#6B5E51]">({item.restaurant_name})</span></span>
                  <span className="tabular-nums font-medium">₹{item.line_total}</span>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10.5px] text-[#6B5E51]">
                Last update: {new Date(order.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
              <div className="flex items-center gap-2">
                {!isCancelled && !isDelivered && (
                  <button
                    type="button"
                    onClick={() => handleAdvance(order.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E8E0D4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E1915] hover:bg-[#F4EEE5]"
                  >
                    <FastForward className="h-3.5 w-3.5" /> Next Step
                  </button>
                )}
                {canCancel && (
                  <button
                    type="button"
                    onClick={() => handleCancel(order.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Cancel Order
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
