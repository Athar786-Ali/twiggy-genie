import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

export const config = {
  rootDir: ROOT_DIR,
  port: Number(process.env.PORT ?? 3001),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  dbPath: process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : process.env.VERCEL
      ? '/tmp/twiggy.db'
      : path.join(ROOT_DIR, 'data', 'twiggy.db'),
  restaurantsJsonPath: path.join(ROOT_DIR, 'data', 'restaurants.json'),
  dishesJsonPath: path.join(ROOT_DIR, 'data', 'dishes.json'),
  intentsJsonPath: path.join(ROOT_DIR, 'data', 'intents.json'),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  tokenSecret:
    process.env.TOKEN_SECRET ??
    process.env.AUTH_SECRET ??
    `twiggy-genie-hmac-${process.env.VERCEL_PROJECT_ID ?? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'local-dev-key-v1'}`,
  orderStepIntervalMs: Number(process.env.ORDER_STEP_INTERVAL_MS ?? 10_000),
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS ?? 600),
  highValueThresholdInr: 2000,
  deliveryFeePerRestaurantInr: 30,
  gstRate: 0.05,
  seedDemoUser: (process.env.SEED_DEMO_USER ?? 'true') !== 'false',
  llm: {
    provider: (process.env.LLM_PROVIDER ?? 'auto').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
    groqApiKey: process.env.GROQ_API_KEY ?? '',
    groqModel: process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
    openrouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
    openrouterModel: process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash',
    openaiApiKey: process.env.OPENAI_API_KEY ?? '',
    openaiModel: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
  },
} as const;

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, defaultAddress: '42 MG Road, Indiranagar, Bengaluru 560038' },
  Mumbai: { lat: 19.076, lng: 72.8777, defaultAddress: '18 Bandra West, Linking Road, Mumbai 400050' },
  Delhi: { lat: 28.6139, lng: 77.209, defaultAddress: '9 Connaught Place, Block B, New Delhi 110001' },
  Hyderabad: { lat: 17.385, lng: 78.4867, defaultAddress: '77 Jubilee Hills, Road No. 36, Hyderabad 500033' },
  Chennai: { lat: 13.0827, lng: 80.2707, defaultAddress: '15 Adyar, Sardar Patel Road, Chennai 600020' },
  Pune: { lat: 18.5204, lng: 73.8567, defaultAddress: '31 Koregaon Park, Lane 7, Pune 411001' },
};

export function resolveCityAlias(input?: string | null): string | null {
  if (!input) return null;
  const normalized = input.trim().toLowerCase();
  const match = Object.keys(CITY_COORDS).find((c) => c.toLowerCase() === normalized);
  if (match) return match;
  if (normalized === 'bangalore' || normalized === 'blr') return 'Bengaluru';
  if (normalized === 'bombay' || normalized === 'bom') return 'Mumbai';
  if (normalized === 'new delhi' || normalized === 'ncr' || normalized === 'del') return 'Delhi';
  if (normalized === 'hyd') return 'Hyderabad';
  if (normalized === 'madras' || normalized === 'maa') return 'Chennai';
  if (normalized === 'pnq') return 'Pune';
  return null;
}

export function resolveCity(input?: string | null): string {
  return resolveCityAlias(input) ?? 'Bengaluru';
}
