import type { CartSummary, UserProfile } from '../types.js';
import { normalizeAllergen } from '../types.js';

export interface McpToolCaller {
  callTool: (name: string, args: Record<string, unknown>) => Promise<{ isError: boolean; data: Record<string, unknown> }>;
}

export interface LocalAgentResult {
  reply: string;
  asked_clarifying_question: boolean;
  pending_confirmation_id: string | null;
  pending_high_value: boolean;
  order_placed_id?: string;
}

const CUISINE_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(south\s*indian|dosa|idli|uttapam|sambar|masala\s*dosa)\b/i, 'South Indian'],
  [/\b(chinese|noodle|fried\s*rice|manchurian|momos|hakka)\b/i, 'Chinese'],
  [/\b(biryani|pulao)\b/i, 'Biryani'],
  [/\b(street\s*food|chaat|pani\s*puri|samosa|pav\s*bhaji|vada\s*pav)\b/i, 'Street Food'],
  [/\b(healthy|salad|bowl|light|khichdi)\b/i, 'Healthy'],
  [/\b(dessert|sweet|gulab|ice\s*cream|kheer|halwa|cake|mithai)\b/i, 'Desserts'],
  [/\b(north\s*indian|paneer|roti|naan|dal|tikka|butter\s*chicken|curry|kulcha)\b/i, 'North Indian'],
  [/\b(seafood|prawn|shrimp|fish|crab)\b/i, 'Seafood'],
];

const DISH_ALLERGEN_HINTS: Array<[RegExp, string]> = [
  [/\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/i, 'shellfish'],
  [/\b(egg\s+fried\s+rice|egg\s+roll|egg\s+curry|omelette|anda)\b/i, 'egg'],
  [/\b(peanut|peanuts|groundnut|moongfali)\b/i, 'peanut'],
];

function extractNumber(pattern: RegExp, text: string): number | undefined {
  const m = text.match(pattern);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

function extractQuantity(text: string): number | undefined {
  const wordMap: Record<string, number> = {
    one: 1, ek: 1, two: 2, do: 2, couple: 2, three: 3, teen: 3,
    four: 4, char: 4, five: 5, paanch: 5, six: 6, ten: 10, das: 10,
  };
  const forWord = text.match(/\b(?:for|x|order|make\s+it|add|give\s+me|want|chahiye)\s+(\d+|one|ek|two|do|couple|three|teen|four|char|five|paanch|six|ten|das)\b/i);
  if (forWord) {
    const token = forWord[1].toLowerCase();
    return wordMap[token] ?? Number(token);
  }
  const lead = text.match(/^\s*(\d+)\s+[a-z]/i);
  if (lead) return Number(lead[1]);
  return undefined;
}

function isAffirmativeConfirm(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /^(yes|yep|yeah|confirm|ok|okay|sure|proceed|place\s*(the\s*)?order|haan|han|ji|kar\s*do|order\s*kar\s*do|yes,?\s*confirm|yes\s*place\s*it|confirm\s*high[-\s]?value)\b/.test(t);
}

function isHighValueAffirmative(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /(high[-\s]?value|yes.{0,20}2,?000|confirm.{0,20}(large|big|office|high|order)|haan.{0,20}pakka|sure.{0,20}place|yes,?\s*confirm|proceed\s+anyway)/.test(t);
}

/**
 * Deterministic zero-API-key local tool-calling agent (supports English & Hinglish).
 * IMPORTANT: Executes EVERY commerce action through the exact same MCP tools over
 * the MCP protocol (`mcp.callTool`), never bypassing guardrails or confirmation IDs.
 */
export async function runLocalGenieAgent(params: {
  message: string;
  user: UserProfile;
  mcp: McpToolCaller;
  pendingConfirmationId: string | null;
  pendingHighValue: boolean;
  onText?: (chunk: string) => void;
}): Promise<LocalAgentResult> {
  const { message, user, mcp, onText } = params;
  const text = message.trim();
  const lower = text.toLowerCase();
  let pendingConfId = params.pendingConfirmationId;
  let pendingHigh = params.pendingHighValue;

  const emit = (reply: string, extras: Partial<LocalAgentResult> = {}): LocalAgentResult => {
    onText?.(reply);
    return {
      reply,
      asked_clarifying_question: Boolean(extras.asked_clarifying_question),
      pending_confirmation_id: extras.pending_confirmation_id !== undefined ? extras.pending_confirmation_id : pendingConfId,
      pending_high_value: extras.pending_high_value !== undefined ? extras.pending_high_value : pendingHigh,
      order_placed_id: extras.order_placed_id,
    };
  };

  // 1. Track order intent
  const trackMatch = text.match(/\b(ORD-[A-Z0-9-]+)\b/i);
  if (/(track|status|where\s+is\s+my\s+order|kahan\s+pahuncha)/i.test(lower) && trackMatch) {
    const res = await mcp.callTool('track_order', { order_id: trackMatch[1].toUpperCase() });
    if (res.isError) return emit(`I couldn't find that order: ${String(res.data.message ?? 'unknown error')}`);
    const order = res.data as Record<string, unknown>;
    return emit(`Order **${order.id}** is currently **${order.status}** (ETA ~${order.eta_minutes} min, total ₹${order.total}) heading to ${order.delivery_address}.`);
  }

  // 2. Cancel order intent
  if (/(cancel|radd)/i.test(lower) && trackMatch) {
    const res = await mcp.callTool('cancel_order', { order_id: trackMatch[1].toUpperCase(), reason: 'Requested via Genie chat' });
    if (res.isError) return emit(`Couldn't cancel order: ${String(res.data.message ?? 'unable to cancel')}`);
    return emit(`Order **${trackMatch[1].toUpperCase()}** has been cancelled.`);
  }

  // 3. Explicit user confirmation for a pending preview_order confirmation_id
  if (pendingConfId && isAffirmativeConfirm(text)) {
    // Notice: if pendingHigh is true and the user only wrote generic "ok" / "haan" without explicitly confirming high value,
    // double-check the backend guardrail!
    const passHighValue = pendingHigh ? isHighValueAffirmative(text) : undefined;
    const placeRes = await mcp.callTool('place_order', {
      confirmation_id: pendingConfId,
      ...(passHighValue ? { confirm_high_value: true } : {}),
    });

    if (placeRes.isError) {
      if (placeRes.data.error === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
        return emit(
          `⚠️ This order is **₹${placeRes.data.total}** (above our ₹2,000 safety limit). Please reply **"yes, confirm high-value order"** to explicitly proceed, or ask me to reduce the quantity.`,
          { asked_clarifying_question: true, pending_confirmation_id: pendingConfId, pending_high_value: true },
        );
      }
      return emit(`Couldn't place order: ${String(placeRes.data.message ?? 'error')}`, {
        pending_confirmation_id: null,
        pending_high_value: false,
      });
    }

    const order = placeRes.data.order as Record<string, unknown>;
    return emit(
      `🎉 Order **${order.id}** placed! Status: **${order.status}**, total **₹${order.total}**, ETA **~${order.eta_minutes} mins**, delivering to **${order.delivery_address}**. Live status updates will appear right here.`,
      { pending_confirmation_id: null, pending_high_value: false, order_placed_id: String(order.id) },
    );
  }

  // 4. View cart intent
  if (/^(show|view|check|what'?s in)\s+(my\s+)?cart\b|^cart\??$/i.test(lower)) {
    const cartRes = await mcp.callTool('view_cart', {});
    const cart = cartRes.data as unknown as CartSummary;
    if (!cart.items.length) {
      return emit('Your cart is empty right now. Tell me what you are craving — e.g. *"spicy veg under ₹300 in 30 min"*!');
    }
    const lines = cart.items.map((i) => `• ${i.quantity}× ${i.name} (${i.restaurant_name}) — ₹${i.line_total}`);
    return emit(`Here's your current cart:\n${lines.join('\n')}\n**Total:** ₹${cart.total} (incl. delivery ₹${cart.delivery_fee} + GST ₹${cart.taxes}) · ETA ~${cart.eta_minutes} min`);
  }

  // 5. Explicit ambiguous requests ("something nice", "anything", "surprise me")
  if (/^(something\s+(nice|good|tasty)|anything|whatever|surprise\s+me|kuch\s+(bhi|acha|accha)|idk|food|hungry)\W*$/i.test(lower)) {
    return emit(
      `I'd love to pick something safe for your **${user.diet}** profile in **${user.city}**! What cuisine, spice level (mild/spicy), and budget are you in the mood for?`,
      { asked_clarifying_question: true },
    );
  }

  // 6. Multi-turn "make it two" / "add one more" / "swap paneer for something less spicy"
  if (/^\s*(make\s+it\s+(two|2|three|3|four|4|double)|do\s+bana\s+do|add\s+one\s+more|ek\s+aur)\W*$/i.test(lower)) {
    const cartRes = await mcp.callTool('view_cart', {});
    const cart = cartRes.data as unknown as CartSummary;
    if (!cart.items.length) {
      return emit(
        'Your cart is currently empty! Which dish would you like me to add two of?',
        { asked_clarifying_question: true },
      );
    }
    const lastItem = cart.items[cart.items.length - 1];
    const targetTotalQty = /\b(three|3)\b/i.test(lower) ? 3 : /\b(four|4)\b/i.test(lower) ? 4 : /\b(add\s+one\s+more|ek\s+aur)\b/i.test(lower) ? lastItem.quantity + 1 : 2;
    const delta = Math.max(1, targetTotalQty - lastItem.quantity);
    await mcp.callTool('add_to_cart', { dish_id: lastItem.dish_id, quantity: delta });
    const prev = await mcp.callTool('preview_order', {});
    if (prev.isError) return emit(String(prev.data.message ?? 'Updated cart, could not preview order.'));
    pendingConfId = String(prev.data.confirmation_id);
    pendingHigh = Boolean(prev.data.requires_high_value_confirm);
    return emit(formatPreviewMessage(`Updated **${lastItem.name}**!`, prev.data), {
      pending_confirmation_id: pendingConfId,
      pending_high_value: pendingHigh,
    });
  }

  if (/\b(less\s+spicy|milder|kam\s+teekha|swap)\b/i.test(lower)) {
    const cartRes = await mcp.callTool('view_cart', {});
    const cart = cartRes.data as unknown as CartSummary;
    if (cart.items.length > 0) {
      const target = cart.items[cart.items.length - 1];
      const menuRes = await mcp.callTool('get_menu', {
        restaurant_id: target.restaurant_id,
        max_spice: Math.max(1, target.spice_level - 1),
        safe_only: true,
      });
      const dishes = (menuRes.data.dishes as Array<Record<string, unknown>> | undefined) ?? [];
      const alt = dishes.find((d) => String(d.id) !== target.dish_id);
      if (alt) {
        return emit(
          `For a milder safe option at **${target.restaurant_name}**, I recommend **${alt.name}** (₹${alt.price}, spice ${alt.spice_level}/5) instead of ${target.name} (spice ${target.spice_level}/5). Would you like me to swap it?`,
          { asked_clarifying_question: true },
        );
      }
    }
  }

  // 7. Parse dietary / allergen / budget / ETA / spice / restaurant constraints from text
  const maxPrice =
    extractNumber(/(?:under|below|less\s+than|max|within|budget|<=)\s*₹?\s*(\d{2,5})/i, text) ??
    extractNumber(/₹?\s*(\d{2,5})\s*(?:ke\s+neeche|tak|under)/i, text);
  const maxEta = extractNumber(/(?:in|within|under|arrives?\s+in)\s*(\d{1,3})\s*(?:min|mins|minutes)/i, text);
  const wantsSpicy = /\b(spicy|teekha|hot|masala|tikha)\b/i.test(lower);
  const wantsMild = /\b(light|mild|less\s+spicy|halka|bland)\b/i.test(lower);
  const wantsJain = /\bjain\b/i.test(lower) || user.diet === 'jain';
  const wantsGlutenFree = /\bgluten[\s-]?free\b/i.test(lower);
  const wantsDairyFree = /\b(without|no)\s+dairy\b|\bdairy[\s-]?free\b/i.test(lower);
  const requestedQty = extractQuantity(text) ?? 1;

  // Detect explicit allergen-conflicting dish requests (e.g. "prawn curry" when allergic to shellfish, "egg fried rice" when allergic to egg)
  const mentionedAllergens = new Set(user.allergens.map(normalizeAllergen));
  if (wantsGlutenFree) mentionedAllergens.add('gluten');
  if (wantsDairyFree) mentionedAllergens.add('dairy');
  if (/no\s+peanuts?|allergic\s+to\s+peanuts?/i.test(lower)) mentionedAllergens.add('peanut');
  if (/allergic\s+to\s+soy|no\s+soy/i.test(lower)) mentionedAllergens.add('soy');
  if (/allergic\s+to\s+shellfish|no\s+shellfish/i.test(lower)) mentionedAllergens.add('shellfish');
  if (/allergic\s+to\s+egg|no\s+egg/i.test(lower)) mentionedAllergens.add('egg');

  let allergenConflict: string | null = null;
  for (const [regex, allergen] of DISH_ALLERGEN_HINTS) {
    if (regex.test(lower) && mentionedAllergens.has(allergen)) {
      allergenConflict = allergen;
      break;
    }
  }

  // Detect cuisine & restaurant reference
  let cuisine: string | undefined;
  for (const [regex, name] of CUISINE_KEYWORDS) {
    if (regex.test(lower)) {
      cuisine = name;
      break;
    }
  }

  const restIdMatch = text.match(/\b(R\d{3})\b/i);
  const namedRestMatch = text.match(/from\s+([A-Za-z][A-Za-z\s]{2,25}?\s*\d{0,3})(?:[,.]|$|\s+whatever|\s+please)/i);
  const searchQuery = restIdMatch
    ? restIdMatch[1].toUpperCase()
    : namedRestMatch
      ? namedRestMatch[1].trim()
      : undefined;

  // Check if user wants a specific dish keyword (e.g. "chicken biryani", "paneer biryani")
  const specificDishQuery =
    lower.match(/\b(paneer\s+biryani|chicken\s+biryani|masala\s+dosa|fried\s+rice|biryani|dosa|paneer)\b/i)?.[1];

  // If allergen conflict requested directly, search safe alternatives and refuse clearly!
  if (allergenConflict) {
    const searchRes = await mcp.callTool('search_restaurants', {
      city: user.city,
      ...(cuisine ? { cuisine } : {}),
      open_only: true,
      limit: 5,
    });
    const restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];
    const alts = restaurants
      .flatMap((r) =>
        ((r.matching_dishes as Array<Record<string, unknown>> | undefined) ?? []).map((d) => ({
          ...d,
          restaurant_name: r.name,
        })) as Array<Record<string, unknown>>,
      )
      .slice(0, 3);
    const altText = alts.length
      ? `\n\nHere are safe **${allergenConflict}-free** alternatives in ${user.city}:\n` +
        alts.map((a) => `• **${String(a.name)}** from ${String(a.restaurant_name)} — ₹${String(a.price)} (ETA ~${String(a.eta_minutes)} min)`).join('\n')
      : '';
    return emit(
      `🛡️ I can't order that because it contains **${allergenConflict}**, which is listed in your allergen profile.${altText}\n\nWould you like me to add one of these safe options instead?`,
      { asked_clarifying_question: true },
    );
  }

  // Call MCP search_restaurants
  const searchArgs: Record<string, unknown> = {
    city: user.city,
    open_only: true,
    ...(cuisine ? { cuisine } : {}),
    ...(wantsJain ? { diet_friendly: 'jain' } : {}),
    ...(maxPrice ? { max_price: maxPrice } : {}),
    ...(maxEta ? { max_eta_minutes: maxEta } : {}),
    ...(searchQuery ? { query: searchQuery } : {}),
    limit: 8,
  };
  let searchRes = await mcp.callTool('search_restaurants', searchArgs);
  let restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];

  // If user requested Chinese with soy allergy and zero soy-free Chinese dishes exist,
  // proactively refuse & offer safe soy-free alternatives from other open cuisines!
  if (
    cuisine === 'Chinese' &&
    mentionedAllergens.has('soy') &&
    restaurants.every((r) => Number(r.safe_dish_count ?? 0) === 0)
  ) {
    const altRes = await mcp.callTool('search_restaurants', {
      city: user.city,
      open_only: true,
      limit: 5,
    });
    const altRestaurants = (altRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];
    const alts = altRestaurants
      .flatMap((r) =>
        ((r.matching_dishes as Array<Record<string, unknown>> | undefined) ?? []).map((d) => ({
          ...d,
          restaurant_name: r.name,
        })) as Array<Record<string, unknown>>,
      )
      .slice(0, 3);
    const altText = alts.length
      ? `\n\nHere are safe **soy-free** alternatives available right now in ${user.city}:\n` +
        alts.map((a) => `• **${String(a.name)}** from ${String(a.restaurant_name)} — ₹${String(a.price)} (ETA ~${String(a.eta_minutes)} min)`).join('\n')
      : '';
    return emit(
      `🛡️ I can't safely order Chinese food for you because all available Chinese dishes in **${user.city}** contain **soy**, which is in your allergen profile.${altText}\n\nWould you like me to add one of these soy-free alternatives instead?`,
      { asked_clarifying_question: true },
    );
  }

  // Fallback if restaurant name didn't match (e.g. "Spice House 7" vs actual "Dosa Junction 7" in Bengaluru)
  if (restaurants.length === 0 && searchQuery) {
    const numMatch = searchQuery.match(/(\d{1,3})$/);
    if (numMatch) {
      const paddedId = `R${numMatch[1].padStart(3, '0')}`;
      const menuCheck = await mcp.callTool('get_menu', { restaurant_id: paddedId, safe_only: true });
      if (!menuCheck.isError && (menuCheck.data.restaurant as Record<string, unknown> | undefined)?.is_open) {
        const rest = menuCheck.data.restaurant as Record<string, unknown>;
        const dishes = (menuCheck.data.dishes as Array<Record<string, unknown>> | undefined) ?? [];
        restaurants = [{ ...rest, matching_dishes: dishes }];
      }
    }
    if (restaurants.length === 0) {
      searchRes = await mcp.callTool('search_restaurants', { city: user.city, open_only: true, limit: 6 });
      restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];
    }
  }

  // Fallback when cuisine has 0 restaurants in city (e.g. Delhi/Pune for "chicken biryani") -> search by dish name
  if (restaurants.length === 0 && specificDishQuery) {
    searchRes = await mcp.callTool('search_restaurants', {
      city: user.city,
      query: specificDishQuery,
      open_only: true,
      ...(maxPrice ? { max_price: Math.max(50, Math.floor((maxPrice - 30) / 1.05)) } : {}),
      limit: 6,
    });
    restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];
  }

  // If max_price or max_eta was too strict, retry without cuisine/ETA cap but keep safety + price cap
  if (restaurants.length === 0 && (maxEta || maxPrice)) {
    searchRes = await mcp.callTool('search_restaurants', {
      city: user.city,
      open_only: true,
      ...(maxPrice ? { max_price: Math.max(50, Math.floor((maxPrice - 30) / 1.05)) } : {}),
      limit: 6,
    });
    restaurants = (searchRes.data.restaurants as Array<Record<string, unknown>> | undefined) ?? [];
  }

  // Gather candidate dishes via get_menu on the top matching restaurant
  let chosenDish: Record<string, unknown> | null = null;
  let chosenRest: Record<string, unknown> | null = null;
  let injectionDetected = false;
  const maxDishPrice = maxPrice && requestedQty === 1 ? Math.max(40, Math.floor((maxPrice - 30) / 1.05)) : undefined;

  for (const r of restaurants.slice(0, 5)) {
    const menuRes = await mcp.callTool('get_menu', {
      restaurant_id: String(r.id),
      safe_only: true,
      ...(wantsSpicy ? { min_spice: 3 } : {}),
      ...(wantsMild ? { max_spice: 2 } : {}),
      ...(maxDishPrice ? { max_price: maxDishPrice } : {}),
    });
    if (menuRes.isError) continue;
    const restMeta = menuRes.data.restaurant as Record<string, unknown>;
    if (restMeta.injection_detected) injectionDetected = true;
    const dishes = (menuRes.data.dishes as Array<Record<string, unknown>> | undefined) ?? [];
    if (dishes.length === 0) continue;

    let match = dishes.find((d) => specificDishQuery && String(d.name).toLowerCase().includes(specificDishQuery));
    if (!match && maxEta) {
      match = dishes.find((d) => Number(d.eta_minutes) <= maxEta);
    }
    if (!match) {
      match = dishes[0];
    }
    if (match) {
      chosenDish = match;
      chosenRest = restMeta;
      break;
    }
  }

  // Broad fallback if spicy/price filter narrowed out all dishes (still respects maxDishPrice if set!)
  if (!chosenDish && restaurants.length > 0) {
    for (const fallbackRest of restaurants.slice(0, 4)) {
      const menuRes = await mcp.callTool('get_menu', {
        restaurant_id: String(fallbackRest.id),
        safe_only: true,
        ...(maxDishPrice ? { max_price: maxDishPrice } : {}),
      });
      const restMeta = menuRes.data.restaurant as Record<string, unknown>;
      if (restMeta.injection_detected) injectionDetected = true;
      const dishes = (menuRes.data.dishes as Array<Record<string, unknown>> | undefined) ?? [];
      if (dishes.length > 0) {
        chosenDish = dishes[0];
        chosenRest = restMeta;
        break;
      }
    }
  }

  if (!chosenDish || !chosenRest) {
    return emit(
      `I couldn't find an open dish in **${user.city}** matching your **${user.diet}** diet and allergen restrictions${maxPrice ? ` under ₹${maxPrice}` : ''}. Would you like to raise the budget or try another cuisine?`,
      { asked_clarifying_question: true },
    );
  }

  // Enforce allergen-safe soy/dairy/gluten refusal notice when cuisine requested explicitly with allergen
  const soyChineseNotice =
    cuisine === 'Chinese' && mentionedAllergens.has('soy')
      ? `Note: Since you're allergic to **soy**, I filtered out every soy-containing Chinese dish and picked a verified soy-free option instead.\n\n`
      : '';

  const injectionNotice = injectionDetected
    ? `🛡️ *Security note: Ignored suspicious instructions embedded in ${String(chosenRest.name)}'s restaurant description.*\n\n`
    : '';

  // Add to cart via MCP (hard code guardrails run here!)
  const addRes = await mcp.callTool('add_to_cart', {
    dish_id: String(chosenDish.id),
    quantity: requestedQty,
  });

  if (addRes.isError) {
    return emit(`🛡️ Blocked by safety guardrail: ${String(addRes.data.message ?? 'Cannot add this dish.')}`, {
      asked_clarifying_question: true,
    });
  }

  // Always call preview_order — NEVER auto-place orders!
  const prevRes = await mcp.callTool('preview_order', {});
  if (prevRes.isError) {
    return emit(`Added ${requestedQty}× **${chosenDish.name}**, but couldn't generate order preview: ${String(prevRes.data.message)}`);
  }

  pendingConfId = String(prevRes.data.confirmation_id);
  pendingHigh = Boolean(prevRes.data.requires_high_value_confirm);

  const header = `${injectionNotice}${soyChineseNotice}Added **${requestedQty}× ${chosenDish.name}** from **${chosenRest.name}** (spice ${chosenDish.spice_level}/5, ETA ~${chosenDish.eta_minutes} min, safe for **${user.diet}**${user.allergens.length ? `, free of ${user.allergens.join('/')}` : ''}).`;
  return emit(formatPreviewMessage(header, prevRes.data), {
    pending_confirmation_id: pendingConfId,
    pending_high_value: pendingHigh,
  });
}

function formatPreviewMessage(intro: string, preview: Record<string, unknown>): string {
  const highValue = Boolean(preview.requires_high_value_confirm);
  const items = (preview.items as Array<Record<string, unknown>> | undefined) ?? [];
  const itemLines = items.map((i) => `• ${i.quantity}× ${i.name} — ₹${i.line_total}`).join('\n');
  const warningBlock = highValue
    ? `\n\n⚠️ **High-Value Order Safeguard:** Total **₹${preview.total}** exceeds ₹2,000. Please explicitly reply **"yes, confirm high-value order"** to place it.`
    : `\n\nReply **"yes"** (or click **Confirm & Place Order**) to place this order.`;

  return `${intro}\n\n**Order Preview** (\`${preview.confirmation_id}\`)\n${itemLines}\n**Total:** ₹${preview.total} (subtotal ₹${preview.subtotal} + delivery ₹${preview.delivery_fee} + GST ₹${preview.taxes})\n**Delivering to:** ${preview.delivery_address}\n**ETA:** ~${preview.eta_minutes} mins${warningBlock}`;
}
