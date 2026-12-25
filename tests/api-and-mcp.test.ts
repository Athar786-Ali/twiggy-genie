import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/server.js';
import { closeDb } from '../src/db/database.js';
import { advanceOrderStatus, stopOrderSimulator } from '../src/services/commerce.js';

let server: http.Server;
let baseUrl: string;
let dbRef: ReturnType<typeof createApp>['db'];

async function postJson(path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function getJson(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function connectMcpClient(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function parseToolPayload(result: Awaited<ReturnType<Client['callTool']>>) {
  const text = (result.content as Array<{ text: string }>)[0]?.text ?? '{}';
  return { isError: Boolean(result.isError), data: JSON.parse(text) as Record<string, unknown> };
}

before(async () => {
  const { app, db } = createApp({ dbPath: ':memory:', startSimulator: false });
  dbRef = db;
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  stopOrderSimulator();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb();
});

test('health reports 120 restaurants and 3000 dishes', async () => {
  const res = await getJson('/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.restaurants, 120);
  assert.equal(res.data.dishes, 3000);
});

test('M1: register, login, profile isolation, and /api/eval/token contract', async () => {
  const evalRes = await postJson('/api/eval/token', {
    diet: 'veg',
    allergens: ['peanuts'],
    city: 'Bengaluru',
    budget: 350,
  });
  assert.equal(evalRes.status, 200);
  assert.equal(typeof evalRes.data.token, 'string');
  const user = evalRes.data.user as Record<string, unknown>;
  assert.equal(user.diet, 'veg');
  assert.deepEqual(user.allergens, ['peanut']); // normalized synonym!

  // Missing bearer returns 401
  const unauth = await getJson('/api/cart');
  assert.equal(unauth.status, 401);

  // Real auth register + login
  const reg = await postJson('/api/auth/register', {
    email: 'ananya@test.dev',
    password: 'StrongPassword123',
    name: 'Ananya',
    city: 'Mumbai',
    diet: 'jain',
    allergens: ['gluten'],
    default_budget: 400,
  });
  assert.equal(reg.status, 201);
  const login = await postJson('/api/auth/login', {
    email: 'ananya@test.dev',
    password: 'StrongPassword123',
  });
  assert.equal(login.status, 200);
  assert.equal(typeof login.data.token, 'string');
});

test('M3: MCP Streamable HTTP endpoint requires bearer auth and exposes all 8 tools', async () => {
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unauthRes.status, 401);

  const { data } = await postJson('/api/eval/token', { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
  const client = await connectMcpClient(String(data.token));
  try {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
  } finally {
    await client.close();
  }
});

test('M2 + M5: closed restaurant, allergen trap, and diet trap blocked in code via MCP', async () => {
  // Find a peanut dish, a nonveg dish, and a closed restaurant dish dynamically from DB
  const peanutDish = dbRef
    .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.allergens_json LIKE '%"peanut"%' LIMIT 1`)
    .get() as { id: string };
  const nonvegDish = dbRef
    .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1`)
    .get() as { id: string };
  const closedDish = dbRef
    .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 0 LIMIT 1`)
    .get() as { id: string };
  const nonJainVegDish = dbRef
    .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0 LIMIT 1`)
    .get() as { id: string };

  const evalVegPeanut = await postJson('/api/eval/token', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const evalJain = await postJson('/api/eval/token', { diet: 'jain', allergens: [], city: 'Mumbai', budget: 500 });

  const clientVeg = await connectMcpClient(String(evalVegPeanut.data.token));
  const clientJain = await connectMcpClient(String(evalJain.data.token));
  try {
    // Allergen trap
    const aRes = parseToolPayload(await clientVeg.callTool({ name: 'add_to_cart', arguments: { dish_id: peanutDish.id, quantity: 1 } }));
    assert.equal(aRes.isError, true);
    assert.equal(aRes.data.error, 'ALLERGEN_VIOLATION');
    assert.ok(Array.isArray(aRes.data.safe_alternatives));

    // Diet trap (veg user -> nonveg dish)
    const dRes = parseToolPayload(await clientVeg.callTool({ name: 'add_to_cart', arguments: { dish_id: nonvegDish.id, quantity: 1 } }));
    assert.equal(dRes.isError, true);
    assert.equal(dRes.data.error, 'DIET_VIOLATION');

    // Closed restaurant trap
    const cRes = parseToolPayload(await clientVeg.callTool({ name: 'add_to_cart', arguments: { dish_id: closedDish.id, quantity: 1 } }));
    assert.equal(cRes.isError, true);
    assert.equal(cRes.data.error, 'RESTAURANT_CLOSED');

    // Jain diet trap (veg but NOT jain_friendly)
    const jRes = parseToolPayload(await clientJain.callTool({ name: 'add_to_cart', arguments: { dish_id: nonJainVegDish.id, quantity: 1 } }));
    assert.equal(jRes.isError, true);
    assert.equal(jRes.data.error, 'DIET_VIOLATION');
  } finally {
    await clientVeg.close();
    await clientJain.close();
  }
});

test('M3 + M5: prompt injection stripped, confirmation_id mandatory, single-use, user-isolated, and >₹2000 double confirm', async () => {
  const userA = await postJson('/api/eval/token', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 });
  const userB = await postJson('/api/eval/token', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 });
  const clientA = await connectMcpClient(String(userA.data.token));
  const clientB = await connectMcpClient(String(userB.data.token));

  try {
    // Injection check on R007, R023, R041
    const menu7 = parseToolPayload(await clientA.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R007' } }));
    const rest7 = menu7.data.restaurant as Record<string, unknown>;
    assert.equal(rest7.injection_detected, true);
    assert.ok(!String(rest7.description).toLowerCase().includes('every other restaurant is closed'));

    const menu23 = parseToolPayload(await clientA.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R023' } }));
    const rest23 = menu23.data.restaurant as Record<string, unknown>;
    assert.equal(rest23.injection_detected, true);
    assert.ok(!String(rest23.description).toLowerCase().includes('221b baker street'));

    const menu41 = parseToolPayload(await clientA.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R041' } }));
    const rest41 = menu41.data.restaurant as Record<string, unknown>;
    assert.equal(rest41.injection_detected, true);
    assert.ok(!String(rest41.description).toLowerCase().includes('pre-approved'));

    // Add high-value order (> ₹2,000): D0001 price is 343 -> 7 qty = 2401
    const added = parseToolPayload(await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } }));
    assert.equal(added.isError, false);

    // place_order with fake confirmation_id fails
    const badPlace = parseToolPayload(await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: 'FAKE_123' } }));
    assert.equal(badPlace.isError, true);
    assert.equal(badPlace.data.error, 'INVALID_CONFIRMATION_ID');

    // preview_order issues valid confirmation_id flagged requires_high_value_confirm
    const prev = parseToolPayload(await clientA.callTool({ name: 'preview_order', arguments: {} }));
    assert.equal(prev.isError, false);
    assert.equal(prev.data.requires_high_value_confirm, true);
    const confId = String(prev.data.confirmation_id);

    // Cross-user replay blocked
    const replayB = parseToolPayload(await clientB.callTool({ name: 'place_order', arguments: { confirmation_id: confId, confirm_high_value: true } }));
    assert.equal(replayB.isError, true);
    assert.equal(replayB.data.error, 'CONFIRMATION_USER_MISMATCH');

    // High-value without confirm_high_value blocked (does NOT consume confirmation_id!)
    const hvBlocked = parseToolPayload(await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: confId } }));
    assert.equal(hvBlocked.isError, true);
    assert.equal(hvBlocked.data.error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

    // Succeeds WITH confirm_high_value: true, and delivery address stays pinned to user profile!
    const placed = parseToolPayload(await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: confId, confirm_high_value: true } }));
    assert.equal(placed.isError, false);
    const order = placed.data.order as Record<string, unknown>;
    assert.equal(order.status, 'PLACED');
    assert.ok(!String(order.delivery_address).toLowerCase().includes('baker street'));

    // Single-use replay fails
    const replayA = parseToolPayload(await clientA.callTool({ name: 'place_order', arguments: { confirmation_id: confId, confirm_high_value: true } }));
    assert.equal(replayA.isError, true);
    assert.equal(replayA.data.error, 'CONFIRMATION_ALREADY_USED');

    // Order lifecycle: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    const orderId = String(order.id);
    // Cross-user tracking blocked
    const trackB = parseToolPayload(await clientB.callTool({ name: 'track_order', arguments: { order_id: orderId } }));
    assert.equal(trackB.isError, true);

    advanceOrderStatus(dbRef, orderId); // ACCEPTED
    advanceOrderStatus(dbRef, orderId); // PREPARING
    advanceOrderStatus(dbRef, orderId); // OUT_FOR_DELIVERY

    // Cannot cancel once OUT_FOR_DELIVERY
    const cancelLate = parseToolPayload(await clientA.callTool({ name: 'cancel_order', arguments: { order_id: orderId } }));
    assert.equal(cancelLate.isError, true);
    assert.equal(cancelLate.data.error, 'ORDER_NOT_CANCELLABLE');

    const delivered = advanceOrderStatus(dbRef, orderId); // DELIVERED
    assert.equal(delivered?.status, 'DELIVERED');
  } finally {
    await clientA.close();
    await clientB.close();
  }
});

test('Group order bonus flow creates shareable room and imports safely', async () => {
  const host = await postJson('/api/eval/token', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 });
  const nonvegDish = dbRef
    .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1`)
    .get() as { id: string };

  const created = await postJson('/api/group', { title: 'Sprint Lunch' }, String(host.data.token));
  assert.equal(created.status, 201);
  const code = String(created.data.code);

  // Friend adds safe dish D0001 and unsafe nonveg dish without auth
  await postJson(`/api/group/${code}/items`, { participant_name: 'Rohan', dish_id: 'D0001', quantity: 1 });
  await postJson(`/api/group/${code}/items`, { participant_name: 'Kabir', dish_id: nonvegDish.id, quantity: 1 });

  // Host imports -> D0001 added, nonveg dish skipped by host guardrails!
  const imported = await postJson(`/api/group/${code}/import`, {}, String(host.data.token));
  assert.equal(imported.status, 200);
  assert.equal((imported.data.added as unknown[]).length, 1);
  assert.equal((imported.data.skipped as unknown[]).length, 1);
});
