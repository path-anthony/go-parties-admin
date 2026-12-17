import { isPerGuestUnit } from "./pricing.js";

// Block FIX1. Ask GO and the customer's cart. The store sends the cart it has
// with every message; the model answers with a cart action (none, add,
// remove, replace) and the items it applies to; this file works out the cart
// that results. Pure. Every id is read against the catalog, so a cart line
// is always a real, public, priced item, and nothing the store typed reaches
// the model.

export type CartAction = "none" | "add" | "remove" | "replace";
export type CartLine = { id: string; name: string; price: number | null; priceUnit: string | null; quantity: number; perGuest: boolean };
type CatalogItem = { id: string; name: string; price: unknown; priceUnit: string | null };

export const MAX_CART_LINES = 50;

const lineFor = (item: CatalogItem, quantity = 1): CartLine => ({
  id: item.id,
  name: item.name,
  price: item.price === null || item.price === undefined ? null : Number(item.price),
  priceUnit: item.priceUnit,
  quantity: isPerGuestUnit(item.priceUnit) ? 1 : quantity,
  perGuest: isPerGuestUnit(item.priceUnit),
});

// The cart the store sent: [{ itemId, quantity? }] (or plain ids). Unknown or
// hidden ids are dropped, repeats merged, quantities kept to 1 to 50.
export function parseAskCart(value: unknown, catalog: Map<string, CatalogItem>): CartLine[] {
  if (!Array.isArray(value)) return [];
  const out = new Map<string, CartLine>();
  for (const entry of value.slice(0, MAX_CART_LINES)) {
    const id = typeof entry === "string" ? entry : entry && typeof entry === "object" ? (entry as { itemId?: unknown; id?: unknown }).itemId ?? (entry as { id?: unknown }).id : null;
    if (typeof id !== "string") continue;
    const item = catalog.get(id);
    if (!item || out.has(id)) continue;
    const q = entry && typeof entry === "object" ? (entry as { quantity?: unknown }).quantity : 1;
    out.set(id, lineFor(item, typeof q === "number" && Number.isInteger(q) && q >= 1 && q <= 50 ? q : 1));
  }
  return [...out.values()];
}

// The cart after the action. Ids not in the catalog are ignored.
export function applyCartAction(current: CartLine[], action: CartAction, ids: string[], catalog: Map<string, CatalogItem>): CartLine[] {
  const known = [...new Set(ids)].map((id) => catalog.get(id)).filter((i): i is CatalogItem => i !== undefined);
  if (action === "none") return current;
  if (action === "replace") return known.map((i) => current.find((l) => l.id === i.id) ?? lineFor(i));
  if (action === "remove") {
    const drop = new Set(known.map((i) => i.id));
    return current.filter((l) => !drop.has(l.id));
  }
  const have = new Set(current.map((l) => l.id));
  return [...current, ...known.filter((i) => !have.has(i.id)).map((i) => lineFor(i))];
}

// Block LAUNCH1. Which messages never change the cart: a question about
// logistics (rain, delivery, setup, space, power, timing, payment, prices,
// policies) that asks for no change. Everything else may, so an add asked
// as a question ("What about a photo booth?", "Could you put in some
// games?") goes through. The model is told the same; this is the backstop.
const QUESTION = /\?\s*$|^\s*(what|what's|whats|how|do|does|did|is|are|can|could|will|would|when|where|who|which|should|if|any|anything)\b/i;
const LOGISTICS = /\b(rains?|raining|rainy|weather|forecast|storms?|wind|windy|deliver|delivers|delivery|delivered|drop[- ]?off|pick[- ]?up|set ?ups?|setting up|take ?down|tear ?down|space|room for|fit|fits|square feet|sq\.? ?ft|surface|grass|pavement|concrete|asphalt|stakes?|power|outlets?|electric(ity)?|generators?|extension cords?|water (hookup|source|access|supply)|hose|spigot|timing|how long|what time|arrive|arrival|pay|paying|payment|deposit|retainer|refund|cancel|cancellation|reschedule|insurance|permits?|policy|policies|price|prices|pricing|cost|costs|how much|fees?|tax|taxes|tip|gratuity|discount)\b/i;
const CHANGE_VERB = /\b(add|adding|include|put in|throw in|remove|drop|take (it |that |them )?(out|off)|get rid of|swap|switch|replace|instead|lower|cheaper|reduce|cut|trim|upgrade|downgrade|rebuild|start over|redo|book it|looks good|go with)\b/i;

export function isLogisticsQuestion(text: string): boolean {
  const t = text.trim();
  return QUESTION.test(t) && LOGISTICS.test(t) && !CHANGE_VERB.test(t);
}

// Whether the customer's latest message may change the cart.
export function wantsCartChange(text: string): boolean {
  return !isLogisticsQuestion(text);
}
