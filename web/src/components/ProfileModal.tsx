import { useState, type FormEvent } from 'react';
import { Check, Copy, Plug, ShieldCheck, X } from 'lucide-react';
import { api, getStoredToken } from '../lib/api';
import type { DietType, UserProfile } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'shellfish', 'egg'];

interface ProfileModalProps {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
}

export function ProfileModal({ user, onClose, onUpdated }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.default_budget);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [copied, setCopied] = useState(false);

  const token = getStoredToken() ?? '<YOUR_TOKEN>';
  const mcpUrl = `${window.location.origin}/mcp`;
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.updateProfile({
        name,
        city,
        address,
        diet,
        allergens,
        default_budget: budget,
      });
      onUpdated(res.user);
      setSavedMsg('Profile & guardrails updated!');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(mcpConfigSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs" role="dialog" aria-modal="true" aria-labelledby="profile-title">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E8E0D4] bg-white p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 id="profile-title" className="font-display text-xl font-bold">Profile, Guardrails & MCP Config</h2>
            <p className="text-xs text-[#6B5E51]">{user.email} · {user.id}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-[#F4EEE5]" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">City</label>
              <select value={city} onChange={(e) => setCity(e.target.value)} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm">
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Saved Delivery Address (pinned in code)</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Diet Restriction</label>
              <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm">
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain (Strict)</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Default Budget (₹)</label>
              <input type="number" min={50} max={20000} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm tabular-nums" />
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#6B5E51]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0F766E]" />
              Blocked Allergens (enforced in API & MCP server)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
                    allergens.includes(a)
                      ? 'bg-red-600 text-white'
                      : 'border border-[#E8E0D4] bg-[#FAF7F2] text-[#6B5E51] hover:bg-[#F0E8DC]'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-medium text-emerald-700">{savedMsg}</span>
            <button type="submit" disabled={saving} className="rounded-xl bg-[#E85A1B] px-5 py-2 text-sm font-bold text-white hover:bg-[#CF4B12] disabled:opacity-60">
              {saving ? 'Saving...' : 'Save Guardrails'}
            </button>
          </div>
        </form>

        {/* External MCP Client Config */}
        <div className="mt-6 rounded-xl border border-teal-200 bg-[#F0FDFA] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold text-[#0F766E]">
              <Plug className="h-4 w-4" />
              Connect Cursor / Claude Desktop / MCP Inspector
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-[#0F766E] border border-teal-200 hover:bg-teal-50"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy JSON'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-[#1E1915] p-3 text-[11px] font-mono text-[#CCFBF1]">
            {mcpConfigSnippet}
          </pre>
        </div>
      </div>
    </div>
  );
}
