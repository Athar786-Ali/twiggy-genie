import { useState, type FormEvent } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import { api, setStoredToken } from '../lib/api';
import type { DietType, UserProfile } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'shellfish', 'egg'];

interface AuthModalProps {
  onSuccess: (user: UserProfile, token: string) => void;
}

export function AuthModal({ onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('42 MG Road, Indiranagar, Bengaluru');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) => (prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setStoredToken(res.token);
        onSuccess(res.user, res.token);
      } else {
        const res = await api.register({
          email,
          password,
          name,
          city,
          address,
          diet,
          allergens,
          default_budget: budget,
        });
        setStoredToken(res.token);
        onSuccess(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.login('demo@twiggy.app', 'TwiggyDemo!2026');
      setStoredToken(res.token);
      onSuccess(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#E8E0D4] bg-white shadow-xl shadow-[#1E1915]/5 md:grid-cols-5">
        {/* Left editorial hero */}
        <div className="relative flex flex-col justify-between bg-[#1E1915] p-8 text-[#FAF7F2] md:col-span-2">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-[#E85A1B] px-3 py-1 text-xs font-bold tracking-wide text-white">
              <UtensilsCrossed className="h-3.5 w-3.5" />
              TWIGGY GENIE
            </div>
            <h1 className="font-display mt-5 text-3xl font-extrabold leading-tight">
              Order safely from any AI assistant.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#D8CFC3]">
              Powered by an authenticated Streamable HTTP MCP server across 120 restaurants and 3,000 dishes in 6 Indian cities.
            </p>
          </div>
          <div className="mt-8 space-y-2.5 border-t border-white/10 pt-6 text-xs text-[#E8E0D4]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>Code-level diet & allergen guardrails</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-400 shrink-0" />
              <span>Prompt-injection stripping on untrusted menus</span>
            </div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#FDBA74] shrink-0" />
              <span>English + Hinglish · Voice · Live SSE tracking</span>
            </div>
          </div>
        </div>

        {/* Right form */}
        <div className="p-8 md:col-span-3">
          <div className="mb-6 flex rounded-xl bg-[#F4EEE5] p-1">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                mode === 'login' ? 'bg-white text-[#1E1915] shadow-sm' : 'text-[#6B5E51]'
              }`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                mode === 'register' ? 'bg-white text-[#1E1915] shadow-sm' : 'text-[#6B5E51]'
              }`}
            >
              Create account
            </button>
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={loading}
            className="mb-5 flex w-full items-center justify-center gap-2 rounded-xl border border-[#E85A1B]/30 bg-[#FFF1E9] px-4 py-2.5 text-sm font-semibold text-[#C2410C] transition hover:bg-[#FFE4D5] disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            Try Demo Account (Veg · Peanut Allergy · Bengaluru)
          </button>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Nair"
                  className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3.5 py-2 text-sm focus:border-[#E85A1B] focus:bg-white"
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Email</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3.5 py-2 text-sm focus:border-[#E85A1B] focus:bg-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Password</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3.5 py-2 text-sm focus:border-[#E85A1B] focus:bg-white"
                />
              </div>
            </div>

            {mode === 'register' && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-sm"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType)}
                      className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-sm"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={100}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3 py-2 text-sm tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#6B5E51]">Delivery Address</label>
                  <input
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E0D4] bg-[#FAF7F2] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#6B5E51]">Allergens to block in code</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
                            active
                              ? 'bg-red-600 text-white shadow-sm'
                              : 'border border-[#E8E0D4] bg-[#FAF7F2] text-[#6B5E51] hover:bg-[#F0E8DC]'
                          }`}
                        >
                          {a.replace('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#E85A1B] py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#CF4B12] disabled:opacity-60"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign in to Genie' : 'Create Account & Start'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
