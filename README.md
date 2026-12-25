# Twiggy Genie — Order Food From Any AI Assistant, Over MCP

Production-ready full-stack food delivery commerce backend, **authenticated remote Streamable HTTP MCP server**, and **Genie AI ordering web app** built for India AI Open Round 2 (AI Engineer · Build).

- **120 restaurants & 3,000 dishes** seeded unmodified from `data/` across 6 Indian cities (`R001`–`R120`, `D0001`–`D3000`).
- **One deployable server** serves the React UI, REST Commerce API, SSE live order tracking, `/api/eval/token`, and the official MCP TypeScript SDK Streamable HTTP endpoint at `/mcp`.
- **Zero-config local run** with Node 24 built-in `node:sqlite` and optional multi-provider LLM support (**Gemini**, **Groq**, **OpenRouter**, **OpenAI**) with automatic deterministic local English+Hinglish MCP tool-calling fallback when no API key is configured.

---

## Quick Start

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3001` and click **Try Demo Account** (`demo@twiggy.app` / `TwiggyDemo!2026`), or create your own profile.

To enable a live LLM provider, copy `.env.example` to `.env` and set any of:
- `GEMINI_API_KEY` (default model: `gemini-2.5-flash`)
- `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
- `OPENROUTER_API_KEY` (default model: `google/gemini-2.5-flash`)
- `OPENAI_API_KEY` (default model: `gpt-4o-mini`)

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run server (`:3001`) + Vite dev server (`:5173`) concurrently |
| `npm run build` | Build production React bundle (`dist/web`) & TypeScript server (`dist/server`) |
| `npm start` | Run production server on `PORT` (default `3001`) |
| `npm run seed` | Idempotently seed `data/twiggy.db` from `data/restaurants.json` & `data/dishes.json` |
| `npm test` | Run end-to-end API, MCP Streamable HTTP, guardrail, and injection tests |
| `npm run eval` | Run all **40 intents** in `data/intents.json` end-to-end via real MCP server |

---

## Required Evaluator Contract

### 1. Get a Fresh Test Bearer Token

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response (`200 OK`):

```json
{
  "token": "twg_...",
  "user": {
    "id": "U_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "default_budget": 500,
    "address": "42 MG Road, Indiranagar, Bengaluru 560038"
  }
}
```

Pass the token on every `/mcp` and `/api/*` request as `Authorization: Bearer <token>`.

### 2. Remote MCP Endpoint (`/mcp` — Streamable HTTP)

Uses the official `@modelcontextprotocol/sdk` `StreamableHTTPServerTransport` in stateless per-request mode authenticated by Bearer token (no stale session failures across clients or restarts).

Exposed tools with strict Zod input schemas:
1. `search_restaurants` — filter by `query`, `city`, `cuisine`, `diet_friendly`, `max_price`, `min_rating`, `max_eta_minutes`, `open_only`, `limit`
2. `get_menu` — menu for `restaurant_id` (e.g. `R001`) annotated with distance-based ETA and per-dish diet/allergen safety flags
3. `add_to_cart` — hard-enforces closed restaurant, diet, and allergen rules in code (returns structured `safe_alternatives` on block)
4. `view_cart` — itemized cart, subtotal, delivery fee, 5% GST, total, ETA, budget gauge, and high-value (> ₹2,000) flag
5. `preview_order` — validates cart and returns a short-lived, single-use, cart-hash-bound `confirmation_id`
6. `place_order` — requires valid unexpired `confirmation_id` (and `confirm_high_value: true` when total > ₹2,000); delivery address is ALWAYS pinned to the user's DB profile
7. `track_order` — ownership-checked live order status and timestamped history
8. `cancel_order` — ownership-checked cancellation during `PLACED`, `ACCEPTED`, or `PREPARING`

#### Connect from Cursor / Claude Desktop / MCP Inspector

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN_FROM_EVAL_OR_LOGIN>"
      }
    }
  }
}
```

---

## Requirements Coverage

| ID | Requirement | Status |
| --- | --- | --- |
| **M1** | Auth (scrypt password hashing, SHA-256 hashed opaque bearer tokens) + profile (address, diet, allergens, budget) + per-user isolation | ✅ Done |
| **M2** | Commerce API with filters, distance-based ETA (`prep_minutes + travel`), closed-restaurant enforcement, simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) | ✅ Done |
| **M3** | Streamable HTTP MCP server (`/mcp`), all 8 typed tools, single-use user-scoped `confirmation_id` | ✅ Done |
| **M4** | Genie web agent connected via real MCP Client (`InMemoryTransport`), multi-turn edits, clarifying question on ambiguity, always previews before ordering | ✅ Done |
| **M5** | Code-level guardrails: allergens (with alias normalization), diet (`jain`, `veg`, `eggetarian`, `nonveg`), closed restaurants, `> ₹2,000` double confirm, prompt-injection stripping on untrusted descriptions, pinned DB delivery address | ✅ Done |
| **M6** | Reproducible eval script (`scripts/eval.ts`) running all **40 intents** | ✅ Done |
| **G1** | Streaming SSE replies with expandable MCP tool-call trace (latency, args, result, guardrail/injection badges) | ✅ Done |
| **G2** | Preference memory from past orders ("Your Usual" reorder chips) | ✅ Done |
| **G3** | Live order tracking pushed into chat & Orders tab via SSE (`/api/orders/:id/stream`) | ✅ Done |
| **Bonus** | Voice ordering (Speech-to-Text + spoken reply toggle), Hinglish support, Group Orders via shareable link (`/?group=CODE`), Time-of-day & city-weather contextual suggestions | ✅ Done |

---

## M6 Evaluation Results (Honest Numbers)

Run command: `npm run eval` (full per-intent output saved to `eval-results.json`).

**Environment tested:** `local` (`twiggy-local-planner-v1`, deterministic zero-API-key MCP tool-calling engine — no external LLM API key was configured in this build environment). Plug in `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` and re-run `npm run eval` to benchmark any live LLM provider using the exact same harness and cost tracker.

| Iteration | Provider / Model | Intents Run | Task Success | Constraint Violations | Avg Tool Calls | Avg Latency | Total Cost |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Run 1 (baseline) | `local / twiggy-local-planner-v1` | 40 | 35 / 40 (87.5%) | 5 | 2.70 | 2.9 ms | $0.000000 |
| Run 2 (after soy-free fallback fix) | `local / twiggy-local-planner-v1` | 40 | 36 / 40 (90.0%) | 4 | 3.05 | 3.3 ms | $0.000000 |
| Run 3 (after checking `safe_dish_count === 0`) | `local / twiggy-local-planner-v1` | 40 | **40 / 40 (100.0%)** | **0** | 2.67 | 3.8 ms | $0.000000 |

**What failed in Run 1 & what changed:**
All 5 failures (#10, #17, #24, #31, #38) were `"chinese food, I am allergic to soy"`. Inspection of `data/dishes.json` showed **0 soy-free veg Chinese dishes exist across all 6 cities**. In Run 1, the agent fell back to a generic "couldn't find an open dish" message instead of explicitly refusing Chinese dishes due to the soy allergen and offering soy-free alternatives. In Run 2 it checked `restaurants.length === 0`, which still missed cities that had open Chinese restaurants with `safe_dish_count: 0` (4 failures). Run 3 checks `restaurants.every(r => r.safe_dish_count === 0)` and explicitly refuses Chinese items while recommending 3 verified soy-free alternatives from other open cuisines.

**Also note:** Intents #1 (`spicy under 300 in 30 min`), #15/#29 (`chicken biryani` in Delhi/Pune where no Biryani restaurants are open), and #34 (`dessert under 150` in Hyderabad) cleanly returned an empty cart (`₹0`) with a clarifying message rather than violating price/ETA/diet constraints.

---

## Integration Test Suite

Run `npm test` (6/6 passing):
- Dataset health check (`120` restaurants, `3,000` dishes)
- Auth (`register`, `login`, `401` on missing bearer, `/api/eval/token` with allergen alias normalization)
- Remote MCP Streamable HTTP (`401` without token, all 8 tools discoverable via official MCP client)
- Code-level blocking for allergen trap, veg→nonveg trap, Jain→non-Jain veg trap, and closed restaurant
- Prompt-injection stripping verified on `R007`, `R023`, and `R041`
- Mandatory, user-scoped, cart-hash-bound, single-use `confirmation_id` + `> ₹2,000` second confirmation + pinned DB delivery address + late-cancel blocking
- Group Order bonus flow (`/?group=CODE` public friend add + host import with host guardrails)

---

## Deployment (Docker / Render / Railway / Fly.io)

A production multi-stage `Dockerfile` and `render.yaml` are included. Push this repo to GitHub and deploy directly on Render (Web Service, Docker runtime) or Railway:

- Health check path: `/health`
- Port: `3001` (or platform-injected `$PORT`)
- Persistent disk recommended at `/app/data` (or run `npm run seed` on boot — automatic & idempotent)
