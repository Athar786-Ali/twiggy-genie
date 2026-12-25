import { useState } from 'react';
import { Check, Copy, ShoppingBag, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import type { CartSummary, GroupOrder, UserProfile } from '../types';

interface GroupOrderModalProps {
  user: UserProfile;
  onClose: () => void;
  onImported: (cart: CartSummary, message: string) => void;
}

export function GroupOrderModal({ user, onClose, onImported }: GroupOrderModalProps) {
  const [title, setTitle] = useState(`${user.name.split(' ')[0]}'s Team Lunch`);
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [friendName, setFriendName] = useState('');
  const [dishId, setDishId] = useState('D0001');
  const [qty, setQty] = useState(1);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const handleCreate = async () => {
    setError('');
    try {
      const created = await api.createGroup(title);
      setGroup(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create group');
    }
  };

  const handleAddFriendItem = async () => {
    if (!group || !friendName.trim()) return;
    setError('');
    try {
      const updated = await api.addGroupItem(group.code, {
        participant_name: friendName.trim(),
        dish_id: dishId.trim().toUpperCase(),
        quantity: qty,
      });
      setGroup(updated);
      setFriendName('');
      setStatusMsg('Added to group order!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add dish');
    }
  };

  const handleImport = async () => {
    if (!group) return;
    setError('');
    try {
      const res = await api.importGroup(group.code);
      const summary = res.skipped.length
        ? `Imported ${res.added.length} item(s). Skipped ${res.skipped.length} due to safety guardrails.`
        : `Imported all ${res.added.length} group item(s) to your cart!`;
      onImported(res.cart, summary);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import');
    }
  };

  const shareUrl = group ? `${window.location.origin}/?group=${group.code}` : '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-2xl border border-[#E8E0D4] bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#E85A1B]" />
            <h2 className="font-display text-lg font-bold">Group Order (Bonus)</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-[#F4EEE5]" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        {!group ? (
          <div className="space-y-4">
            <p className="text-sm text-[#6B5E51]">
              Create a shared link so friends can add their dishes without an account. When you import into your cart, Twiggy guardrails still verify safety!
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Group Title</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm" />
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button type="button" onClick={handleCreate} className="w-full rounded-xl bg-[#E85A1B] py-2.5 text-sm font-bold text-white hover:bg-[#CF4B12]">
              Create Shared Group Link
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#6B5E51]">Room Code: <span className="font-mono text-[#1E1915]">{group.code}</span></div>
                  <div className="text-xs text-[#6B5E51] break-all">{shareUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(shareUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white border border-[#E8E0D4] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#F4EEE5]"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2">
              <input placeholder="Friend name" value={friendName} onChange={(e) => setFriendName(e.target.value)} className="col-span-5 rounded-xl border border-[#E8E0D4] px-3 py-2 text-xs" />
              <input placeholder="Dish ID" value={dishId} onChange={(e) => setDishId(e.target.value)} className="col-span-3 rounded-xl border border-[#E8E0D4] px-2.5 py-2 text-xs font-mono" />
              <input type="number" min={1} max={10} value={qty} onChange={(e) => setQty(Number(e.target.value))} className="col-span-2 rounded-xl border border-[#E8E0D4] px-2 py-2 text-xs tabular-nums" />
              <button type="button" onClick={handleAddFriendItem} className="col-span-2 rounded-xl bg-[#1E1915] text-xs font-semibold text-white hover:bg-black">
                Add
              </button>
            </div>

            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-[#E8E0D4] p-2.5">
              {group.items.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#6B5E51]">No dishes added yet. Share the link or add a friend item above.</p>
              ) : (
                group.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between text-xs">
                    <span>
                      <strong>{item.participant_name}</strong>: {item.quantity}× {item.dish_name}
                    </span>
                    <span className="tabular-nums font-medium">₹{item.line_total}</span>
                  </div>
                ))
              )}
            </div>

            {statusMsg && <p className="text-xs text-emerald-700">{statusMsg}</p>}
            {error && <p className="text-xs text-red-600">{error}</p>}

            <button
              type="button"
              onClick={handleImport}
              disabled={group.items.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E85A1B] py-2.5 text-sm font-bold text-white hover:bg-[#CF4B12] disabled:opacity-50"
            >
              <ShoppingBag className="h-4 w-4" />
              Import Group Order to Cart (₹{group.subtotal})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
