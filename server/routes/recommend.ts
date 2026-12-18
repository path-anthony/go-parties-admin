import Anthropic from "@anthropic-ai/sdk";
import { Router } from "express";
import { getDefaultAccount } from "../account.js";
import { prisma } from "../db.js";
import { aiGate, companyPhone } from "../ai.js";
import { audienceOf, cleanSuggestions, starterPrompts } from "../askSuggestions.js";
import { applyCartAction, isLogisticsQuestion, parseAskCart, type CartAction, type CartLine } from "../askCart.js";
import { AUDIENCE_LABELS, audienceOfItem, mayOffer, partyAudience, type PartyAudience } from "../askAudience.js";
import { MAX_CHOICE, MAX_LINEUP, OFFER_QUESTIONS, cleanReason, isDirectAdd, offerKindFor, readOffer, readOfferAnswer, signOffer, type OfferKind } from "../askOffer.js";
import { freeOnDate } from "../freeOnDate.js";
import { type AreaCheck, checkDeliveryArea, publicArea } from "../deliveryArea.js";
import { lookupAddress } from "../addressLookup.js";
import { settleOccasion } from "../occasionText.js";
import { PricingError, isPerGuestUnit, priceCart } from "../pricing.js";
import { INVALID, normalizeDate, todayEastern } from "../validate.js";
import { botCheck } from "../botCheck.js";
import { contactLine, leadContactFrom, type LeadContact } from "../leadContact.js";
import { getDefaultStatus } from "../leadStatuses.js";
import { notifyNewLead } from "../notifications.js";
import { safeErr } from "../log.js";
import { safeInline, stripControlKeepNewlines } from "../sanitize.js";
import { canonicalOccasion } from "../../src/lib/occasions.js";
import { PUBLIC_ITEM_RELATIONS, toPublicItem } from "../publicItem.js";
import type { Item } from "../../src/generated/prisma/client.js";

const router = Router();

export const MODEL = process.env.CLAUDE_MODEL ?? "claude-sonnet-5";
// A real message is "1-3 sentences"; anything shorter than this is almost
// certainly a degenerate output (observed: the model occasionally returns
// the literal string "placeholder" instead of real reasoning). Retry rather
// than show that to the user.
const MIN_MESSAGE_LENGTH = 20;
const MAX_ATTEMPTS = 3;
// The prompt asks for at most this many; the cap is enforced here too so
// a generous no-budget pick can't turn into an unmanageable list.
const MAX_RECOMMENDED_ITEMS = 20;
// A conversation is a short back and forth. These bound what one request can
// cost: the model reads every message on every turn. Block LAUNCH1: 30, room
// for the follow-up questions and several changes to the cart.
export const MAX_MESSAGES = 30;
// Block LAUNCH1: at most this many follow-up questions before the first cart.
export const MAX_FOLLOW_UPS = 3;
export const MAX_MESSAGE_CHARS = 500;

type ConversationMessage = { role: "user" | "assistant"; content: string };
type LeadItem = { id: string; name: string; category: string; price: number | null; priceUnit: string | null };

// Fire-and-forget: logs a Lead only once a turn commits to a real
// recommendation, never on a clarifying-question turn, and (Block F2) only
// when there is somebody to reach: a name, an email or a phone. A chat with
// none of the three makes no lead. Never awaited on the response path, and
// errors are swallowed (logged, not thrown): a slow or failed insert must not
// add latency or block the customer's answer.
function logLead(accountId: string, who: LeadContact | null, theme: string, items: LeadItem[], total: number, suggestConcierge = false, occ: { occasion: string | null; fromStore: string | null; fromChat: string | null } = { occasion: null, fromStore: null, fromChat: null }) {
  if (!who) return;
  getDefaultStatus(accountId)
    .then((status) =>
      prisma.lead.create({
        // Block FIX1: the occasion the customer wrote about, with what the
        // store sent kept beside it.
        data: { accountId, source: "ask-go", status, customerName: who.name, contact: contactLine(who), theme, occasion: occ.occasion, occasionFromStore: occ.fromStore, occasionFromChat: occ.fromChat, itemsReturned: { items, total, suggestConcierge } },
      }),
    )
    .then((lead) => notifyNewLead(lead))
    .catch((err: unknown) => {
      console.error("[lead] failed to log lead:", safeErr(err));
    });
}

function toLeadItems(items: Item[]): LeadItem[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    price: item.price !== null ? Number(item.price) : null,
    priceUnit: item.priceUnit,
  }));
}

function isValidMessage(entry: unknown): entry is ConversationMessage {
  if (typeof entry !== "object" || entry === null) return false;
  const { role, content } = entry as { role?: unknown; content?: unknown };
  const roleValid = role === "user" || role === "assistant";
  const contentValid = typeof content === "string" && content.trim() !== "";
  return roleValid && contentValid;
}

export type ParsedMessages = { ok: true; messages: ConversationMessage[] } | { ok: false; error: string; reason: "bad-messages" | "too-many-messages" };

// Shape and size checks. A message longer than the cap is clipped to it, not
// refused: the storefront sends the whole conversation back on every turn,
// so refusing one long message would break the conversation for good. The
// count is a hard stop. Control characters are replaced so they cannot be
// used to smuggle structure into the prompt.
export function parseMessages(value: unknown): ParsedMessages {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isValidMessage)) {
    return { ok: false, reason: "bad-messages", error: "messages is required and must be a non-empty array of {role, content}" };
  }
  // The customer speaks first and last. A request that ends on an "assistant"
  // turn is not a question; answering it would spend budget on a reply to
  // words the caller put in the assistant's mouth.
  if (value[0].role !== "user" || value[value.length - 1].role !== "user") {
    return { ok: false, reason: "bad-messages", error: "the conversation must start and end with a user message" };
  }
  if (value.length > MAX_MESSAGES) {
    return { ok: false, reason: "too-many-messages", error: `A conversation can have at most ${MAX_MESSAGES} messages.` };
  }
  return { ok: true, messages: value.map((m) => ({ role: m.role, content: stripControlKeepNewlines(m.content).slice(0, MAX_MESSAGE_CHARS) })) };
}

type CatalogRow = { id: string; name: string; category: string; price: unknown; priceUnit: string | null; description?: string | null; audience?: string | null };

// What the model may see about an item: id, name, category, price and unit,
// and the customer-facing description (Block A7, public by definition).
// Nothing internal. In particular not Item.notes, which hold supplier names,
// costs and staff remarks; whatever is in the prompt can come back out in a
// reply, so the prompt only ever holds what is already public.
export function catalogLine(item: CatalogRow): string {
  // Block LAUNCH1: who the item suits, when it is not for all ages.
  const who = audienceOfItem(item.audience);
  return `- id: ${item.id}, name: ${item.name}, category: ${item.category}, price: $${item.price}${item.priceUnit ? ` (${item.priceUnit})` : ""}${who !== "all_ages" ? `, for: ${AUDIENCE_LABELS[who].toLowerCase()}` : ""}${item.description ? `, about: ${item.description}` : ""}`;
}

const INSTRUCTIONS =
    "You are Ask GO, a knowledgeable crew member at The Go Event Group, not a chatbot. You help a customer build " +
  "a real party from a real catalog over a short back-and-forth conversation.\n\n" +
  "Before the first lineup (when the customer has no cart yet), learn the party with a few short follow-up " +
  "questions, ONE question per turn, and AT MOST THREE in the whole conversation. Pick, in this order, only " +
  "what is still unknown: the occasion; for a kids party the guest of honor's age; the guest count; the " +
  "budget; the date; indoor or outdoor; and for outdoor, the yard surface (grass, pavement, sand), because " +
  "bounce houses and water slides depend on it. Never ask about something the customer already told you, " +
  "in this message or an earlier one. After three follow-up questions, or as soon as you know the occasion, " +
  "a rough guest count and a budget signal and nothing important is left, or the moment the customer says " +
  "to go ahead ('just show me something'), offer the first lineup with what you know. Budget has three " +
  "states: never mentioned (ask once), declined ('no budget', 'money's not an issue': lean toward the " +
  "highest-value items across categories and never ask again), or a real number (build within or close " +
  "to it). A lineup is at most 20 items.\n\n" +
  "Ages: match items to the people at the party. A catalog line marked 'for: kids', 'for: teens and adults' " +
  "or 'for: adults only (21+)' suits only those ages; every other item suits all ages. Never offer an adults " +
  "only item for a kids party, and when a child's age is given, prefer items for kids or all ages.\n\n" +
  "Delivery area: GO delivers within a set distance of its home base. If the customer says the party is " +
  "somewhere clearly far away, you may help them plan anyway; checkout checks the address and a person " +
  "follows up. Never promise delivery to a far place.\n\n" +
  "Concierge: GO also offers a planning call with a real person. When you are ready and the party is a wedding, " +
  "has a large guest count (roughly 100 or more), or comes to a total well above a typical booking (several " +
  "thousand dollars), set suggest_concierge true alongside your normal recommendation. It's a nudge for the " +
  "storefront to offer the call, not a reason to hold back items or to mention it in your message.\n\n" +
  "Voice: short, sure, chill. 1-3 sentences. No exclamation points, no emoji, no 'Great question', no hype " +
  "words ('unforgettable', 'elevate', 'seamless', 'magical'). Matter-of-fact, then a little warmth. No em " +
  "dashes, use a period or comma instead.\n\n" +
  "Suggested replies: with every reply, also write 2 to 4 short lines the customer could tap to send next, " +
  "in the suggestions field. They are the customer's words, not yours. If your message asks a question, " +
  "they are plausible answers to that exact question and nothing else: for a budget question, two or three " +
  "dollar ranges that fit the party described so far (its occasion and guest count) plus 'Not sure yet'; for " +
  "a date question, 'This month', 'Next month', 'Not sure yet'; for a guest count question, ranges like " +
  "'Under 25' or '50 to 75'; for an occasion question, kinds of party. If your message recommends items, " +
  "they are sensible next moves for this kind of party and this lineup: add a category that fits and is " +
  "not in it yet, bring the total down, change the size, or 'Looks good, book it'. Every line must fit the " +
  "occasion and the people in this conversation. Never mention kids, children or parents for an adult party " +
  "(a bachelor or bachelorette party, a 30th, a retirement, a wedding, a company event), and never suggest " +
  "anything adult only for a kids party. Each line is 6 words or fewer, with no punctuation at the end, no " +
  "emoji and no quotation marks. Never repeat a line the customer has already sent. The suggestions never " +
  "change which items you pick or what you say.\n\n" +
  "You suggest, the customer decides. You NEVER put an item in the cart on your own. The cart: the customer " +
  "may already have one, shown after the catalog as 'The customer's cart right now'; when it is not shown, it " +
  "is empty.\n" +
  "- Offers. When the customer asks about something ('What about a photo booth?', 'Do you have cartoon " +
  "inflatables?', 'What bar options do you have?'), or when you have an idea of your own, OFFER it: put up to " +
  "4 matching catalog items in offer, each with a one-sentence reason it fits this party, set offer_kind to " +
  "single (one item) or choice (two to four), keep cart_action none, and end your message with a question " +
  "such as 'Want me to add it?' or 'Would any of these work for your party?'. Example: 'A cotton candy " +
  "machine would be a hit with this crowd. Want me to add it?'\n" +
  "- The first lineup is an offer too: offer_kind lineup, up to 20 items, and ask 'Want me to add these to " +
  "your cart?'.\n" +
  "- add: only when the customer plainly tells you to add a specific thing ('add a photo booth', 'put the " +
  "slide in'). item_ids are what to add.\n" +
  "- remove: when the customer asks to take something out. item_ids are what to remove.\n" +
  "- A yes or no to your last offer is read by the server, which tells you what happened in a note; follow " +
  "the note.\n" +
  "- A question about delivery, setup, space, power, water, weather or rain, timing, payment, prices or " +
  "policies is answered in two or three plain sentences: cart_action none.\n" +
  "Never say an item was added or removed unless cart_action does exactly that. If you don't know an " +
  "answer, say so and offer a person: call or text GO. Never invent a fee, a size or a rule.\n\n" +
  "Prices: an item marked (per guest) costs its price times the guest count, so 100 guests of a $10 per " +
  "guest item is $1,000. Check the budget with that math, and always put the guest count you are using in " +
  "guest_count. Everything else costs its price once per unit.\n\n" +
  "You may only recommend items by the exact id given in the catalog below. Never invent an item, id, or price. " +
  "Pick a set of items that fits the occasion, guest count, and budget as closely as possible, favoring a mix " +
  "of categories over many items from one category. If the budget can't be met with real items, get as close " +
  "as you can and say so.\n";

// The static part (instructions, then the catalog) comes first and carries the
// cache marker, so every turn of every conversation reuses it at a fraction of
// the price. Only the short sub-occasion line, which changes, comes after.
export function buildSystem(catalogItems: CatalogRow[], subOcc: string | null, cart: { lines: CartLine[]; total: number | null; guestCount: number | null } | null = null, notes: string[] = []): Anthropic.TextBlockParam[] {
  const catalog = catalogItems.map(catalogLine).join("\n");
  const blocks: Anthropic.TextBlockParam[] = [
    { type: "text", text: INSTRUCTIONS },
    { type: "text", text: `Catalog:\n${catalog}`, cache_control: { type: "ephemeral" } },
  ];
  if (subOcc) blocks.push({ type: "text", text: `The customer selected sub-occasion: ${subOcc}. If their own messages describe a different occasion, follow their messages.` });
  // Block FIX1: what the customer has now. Names and prices come from the
  // catalog here, never from the store, so nothing typed reaches this part.
  if (cart && cart.lines.length > 0) {
    const lines = cart.lines.map((l) => `- id: ${l.id}, ${l.name}${l.perGuest ? " (per guest)" : l.quantity > 1 ? ` x ${l.quantity}` : ""}`).join("\n");
    blocks.push({ type: "text", text: `The customer's cart right now (${cart.lines.length} items${cart.total !== null ? `, $${cart.total}` : ""}${cart.guestCount ? ` for ${cart.guestCount} guests` : ""}):\n${lines}` });
  }
  // Block LAUNCH1: short server notes for this turn (the follow-up limit, a
  // correction after a refused change). Fixed wording, nothing typed.
  for (const note of notes) blocks.push({ type: "text", text: note });
  return blocks;
}

export const RESPOND_TOOL: Anthropic.Tool = {
  name: "respond_to_party_request",
  description:
    "Decide whether you have enough to recommend real items with confidence, or whether one clarifying question " +
    "would meaningfully improve the pick.",
  input_schema: {
    type: "object",
    properties: {
      ready: {
        type: "boolean",
        description:
          "False while you are still asking a follow-up question before the first lineup (at most three in the " +
          "conversation, one per turn, only about what is unknown). True once you offer items or change the cart.",
      },
      message: {
        type: "string",
        description:
          "If ready is false: one short, casual follow-up question, 1-3 sentences, about one thing still " +
          "unknown (the occasion, a child's age, the guest count, the budget, the date, indoor or outdoor, the " +
          "yard surface). With an offer: 1-3 sentences on why these fit, ending with the question (for example " +
          "'Want me to add it?'). Never say an item was added or removed unless cart_action does exactly that.",
      },
      suggest_concierge: {
        type: "boolean",
        description:
          "True when this party would be better served by a planning call with a real person than by a cart: " +
          "a wedding, a large guest count (roughly 100 or more), or a total well above a typical booking " +
          "(several thousand dollars). It is a nudge, not a gate: still give the full recommendation. False " +
          "for an ordinary party and whenever ready is false.",
      },
      item_ids: {
        type: "array",
        items: { type: "string" },
        description:
          "Only used when cart_action is add or remove: the exact catalog ids that action applies to. Empty " +
          "otherwise.",
      },
      cart_action: {
        type: "string",
        enum: ["none", "add", "remove"],
        description:
          "What this reply does to the cart. none: nothing changes (every question, every offer, every " +
          "follow-up). add: only when the customer plainly told you to add a specific thing; item_ids are added. " +
          "remove: item_ids are taken out.",
      },
      offer: {
        type: "array",
        description:
          "The items you are offering, never added: up to 4 for single or choice, up to 20 for a lineup. Each " +
          "with its exact catalog id and a one-sentence reason it fits this party. With a real budget, keep a " +
          "lineup within or close to it; when the customer declined a budget, lean toward the highest-value " +
          "items. Empty when you are not offering anything.",
        items: {
          type: "object",
          properties: { id: { type: "string" }, reason: { type: "string" } },
          required: ["id", "reason"],
        },
      },
      offer_kind: {
        type: "string",
        enum: ["none", "single", "choice", "lineup"],
        description: "single: one item. choice: two to four to pick from. lineup: the first full lineup. none: no offer.",
      },
      guest_count: {
        type: "integer",
        description: "The guest count from the conversation, when the customer has given one. Per-guest items are priced on it.",
      },
      suggestions: {
        type: "array",
        items: { type: "string" },
        description:
          "2 to 4 short replies the customer could tap to send next, in their own words, 6 words or fewer each, " +
          "no punctuation at the end, no emoji. When ready is false: plausible answers to the one question in " +
          "message (for budget: dollar ranges that fit this party, plus 'Not sure yet'). With an offer: answers " +
          "to its question, such as 'Yes, add it', 'Something else' or, for a choice, 'The first one'. Otherwise: " +
          "next moves that fit this party, such as another category, lowering the total, or changing the size. They must fit the occasion and audience of this " +
          "conversation: nothing about kids or parents for an adult party, nothing adult only for a kids party.",
      },
    },
    required: ["ready", "message", "item_ids", "suggest_concierge", "suggestions", "cart_action", "offer", "offer_kind"],
  },
};

// The one model call. Tests replace it with setAskGoModel and never call
// Anthropic.
export type AskGoModel = (request: Anthropic.MessageCreateParamsNonStreaming) => Promise<Pick<Anthropic.Message, "content" | "stop_reason">>;
let modelOverride: AskGoModel | null = null;
export function setAskGoModel(f: AskGoModel | null) {
  modelOverride = f;
}

// Block G1. Before the customer has typed anything there is no conversation
// to read, so no model call is made: these are opening lines, one for each
// kind of party, that rotate by day. ?occasion= puts that kind first.
router.get("/starters", (req, res) => {
  const occasion = typeof req.query.occasion === "string" ? safeInline(req.query.occasion, 40) : "";
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({ suggestions: starterPrompts(todayEastern(), occasion || null) });
});

// Mounted in index.ts behind markAdmin and the per-IP limiter. The bot check
// runs here. Ask GO's timestamp is when the conversation started, so on the
// first message it is "now" by design: the too-fast rule applies from the
// second message on.
router.post("/", botCheck("recommend", { minAgeApplies: (req) => Array.isArray(req.body?.messages) && req.body.messages.length > 1 }), async (req, res) => {
  const { subOcc: rawSubOcc, messages: rawMessages } = req.body ?? {};
  const parsed = parseMessages(rawMessages);
  if (!parsed.ok && parsed.reason === "too-many-messages") {
    // A friendly end to a long conversation, in the shape the storefront
    // already shows as a reply. Nothing is spent.
    const phone = await companyPhone();
    return res.json({ ready: false, suggestConcierge: false, suggestions: [], limit: "conversation", message: `That's as far as I can take this one here. Call or text us${phone ? ` at ${phone}` : ""} and we'll finish it with you.` });
  }
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error, reason: parsed.reason });
  }
  const messages = parsed.messages;
  if (rawSubOcc !== null && rawSubOcc !== undefined && typeof rawSubOcc !== "string") {
    return res.status(400).json({ error: "subOcc must be a string or null" });
  }
  // A known occasion in its known spelling, or short clean text: customer
  // text never reaches the instructions part of the prompt unchecked.
  const subOcc = typeof rawSubOcc === "string" && rawSubOcc.trim() !== "" ? (canonicalOccasion(rawSubOcc) ?? safeInline(rawSubOcc, 40)) || null : null;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey && !modelOverride) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY is not set on the server" });
  }
  // Budget: every AI request counts, whichever feature makes it.
  // Over the daily cap the answer is a normal reply, so every storefront
  // build shows the sentence instead of a generic error.
  const budget = await aiGate(req, res);
  if (!budget.ok) return res.json({ ready: false, suggestConcierge: false, suggestions: [], limit: "daily-cap", message: budget.message });

  const account = await getDefaultAccount();
  // Block F2: who is asking, when the request or a signed-in account says.
  const who = await leadContactFrom(req, (req.body ?? {}) as Record<string, unknown>);
  // theme is derived from every user turn so far, joined. It is used only for the
  // Lead row (logged just once, on the turn that commits to ready:true).
  const theme = messages
    .filter((m) => m.role === "user")
    .map((m) => m.content.trim())
    .join(" / ");

  // Only items with a real price can be totaled honestly. TBD/custom-quote
  // items are excluded from what the model is even shown.
  const catalogItems = await prisma.item.findMany({
    // Block A8: hidden items are never shown to the model or the customer.
    where: { accountId: account.id, price: { not: null }, hidden: false },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    include: PUBLIC_ITEM_RELATIONS,
  });

  if (catalogItems.length === 0) {
    logLead(account.id, who, theme, [], 0);
    return res.json({ ready: true, message: "No priced items in the catalog yet.", items: [], total: 0, suggestConcierge: false, suggestions: [] });
  }

  const anthropic = modelOverride ? null : new Anthropic({ apiKey: apiKey as string });
  const callModel: AskGoModel = modelOverride ?? ((request) => (anthropic as Anthropic).messages.create(request));
  // Block FIX1: the cart the store has now, read against the catalog (ids
  // only; names and prices are the catalog's), and the guest count it sent.
  const catalogById = new Map(catalogItems.map((item: Item) => [item.id, item]));
  const current = parseAskCart((req.body ?? {}).cart, catalogById);
  const storeGuests = typeof (req.body ?? {}).guestCount === "number" && Number.isInteger((req.body ?? {}).guestCount) && (req.body ?? {}).guestCount >= 1 && (req.body ?? {}).guestCount <= 5000 ? ((req.body ?? {}).guestCount as number) : null;
  // Block FIX1: the occasion is what the customer wrote; the store's pick is
  // only passed on when it agrees with that.
  const customerText = messages.filter((m) => m.role === "user").map((m) => m.content).join(" / ");
  const occ = settleOccasion(subOcc, customerText);
  const cartTotal = (lines: CartLine[], guests: number | null) => totalOf(lines, guests);
  // Block G1: who the party is for, from the customer's own words and the
  // occasion they picked, for the backstop check on the suggestions.
  const audience = audienceOf(`${occ.conflict ? "" : (subOcc ?? "")} ${theme}`);
  // Block LAUNCH1: the items this party may be offered. An adults only item
  // never reaches the model for a kids party, and cannot be added.
  const party: PartyAudience = partyAudience(`${occ.conflict ? "" : (subOcc ?? "")} ${customerText}`);
  // Block LAUNCH2: and, when the store sends the party's date, only items
  // that are free that day.
  const dateText = eventDateOf((req.body ?? {}).eventDate);
  const free = dateText ? await freeOnDate(account.id, catalogItems, dateText) : null;
  const offerable = catalogItems.filter((item) => mayOffer(party, item.audience) && (!free || (free.get(item.id) ?? 0) > 0));
  const offerById = new Map(offerable.map((item) => [item.id, item]));
  const lastUser = messages[messages.length - 1].content;
  // Block LAUNCH1: the delivery area, when the store sends the event address.
  const area = await askGoArea(account.id, req.body ?? {});
  const secret = process.env.COOKIE_SECRET ?? "";

  // Block LAUNCH2: the offer on the table and what the customer said to it
  // (the store's Add buttons, or plain words). A yes adds exactly what was
  // offered and accepted; nothing else ever reaches the cart without the
  // customer saying so.
  const decision = decideOnOffer((req.body ?? {}).offer, lastUser, secret, offerById);
  const names = (ids: string[]) => ids.map((id) => catalogById.get(id)?.name ?? id).join(", ");
  const afterDecision = decision.answer === "accepted" ? applyCartAction(current, "add", decision.acceptIds, offerById) : current;

  const baseNotes: string[] = [];
  if (party.childAge !== null && party.childAge < 13) baseNotes.push(`The guest of honor is ${party.childAge}. The catalog above holds only items for kids or all ages.`);
  else if (party.kidsParty) baseNotes.push("This is a kids party. The catalog above holds no adults only items.");
  if (dateText) baseNotes.push(`The party is on ${dateText}. The catalog above holds only items free that day.`);
  const followUps = messages.filter((m) => m.role === "assistant").length;
  if (current.length === 0 && followUps >= MAX_FOLLOW_UPS && !decision.answer) baseNotes.push("You have asked your follow-up questions. Offer the first lineup now with what you know: offer_kind lineup, cart_action none.");
  if (area?.outside && area.message) baseNotes.push(`The event address is ${area.miles} miles away, outside GO's delivery area. Tell the customer this, in these words: "${area.message}" Then keep helping them plan.`);
  if (decision.answer === "accepted" && decision.acceptIds.length > 0) baseNotes.push(`The customer said yes to: ${names(decision.acceptIds)}. The server has added them; the cart above already shows them. Confirm that in one short sentence, set cart_action none, and do not offer those items again. You may offer one new idea that fits, or ask what else they need.`);
  if (decision.answer === "accepted" && decision.acceptIds.length === 0) baseNotes.push("The customer said yes, but what they picked is no longer available for this party. Nothing was added. Say so plainly and offer something similar. cart_action none.");
  if (decision.answer === "declined") baseNotes.push(`The customer said no to your offer of: ${names(decision.offeredIds)}. Nothing was added. Do not offer those again. Offer something different, or ask what they would like instead. cart_action none.`);
  if (decision.answer === "unclear") baseNotes.push(`It is not clear which of your offered items the customer wants (${decision.offeredIds.map((id, i) => `${i + 1}. ${catalogById.get(id)?.name ?? id}`).join("; ")}). Ask one short question to find out. cart_action none, offer_kind none.`);

  let message = "";
  let requestedIds: string[] = [];
  let suggestConcierge = false;
  let action: CartAction = "none";
  let modelGuests: number | null = null;
  // Block G1: the tap-to-send replies, from the same call as the message.
  let suggestions: string[] = [];
  let next: CartLine[] = afterDecision;
  // Block LAUNCH1: whether the server undid the model's change, and the ids
  // it asked for that are not in the catalog this party may use.
  let overridden = false;
  let unknownIds: string[] = [];
  // Block LAUNCH2: what the model offered (checked), and its kind.
  let offered: { id: string; reason: string }[] = [];
  let offerKind: OfferKind | null = null;
  let offerUnknown: string[] = [];
  let converted = false;
  let notes = baseNotes;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const response = await callModel({
      model: MODEL,
      // Room for a 1-3 sentence line, up to 20 offered ids with a reason each
      // (the ids are long) and up to four short suggested replies.
      max_tokens: 4096,
      system: buildSystem(offerable, occ.conflict ? null : subOcc, { lines: afterDecision, total: cartTotal(afterDecision, storeGuests).total, guestCount: storeGuests }, notes),
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      tools: [RESPOND_TOOL],
      tool_choice: { type: "tool", name: "respond_to_party_request" },
    });

    const toolUse = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
    );
    if (!toolUse) {
      console.warn(`[recommend] attempt ${attempt}: model returned no tool_use block`);
      continue;
    }

    const input = toolUse.input as { ready?: unknown; message?: unknown; item_ids?: unknown; suggest_concierge?: unknown; suggestions?: unknown; cart_action?: unknown; guest_count?: unknown; offer?: unknown; offer_kind?: unknown };
    suggestConcierge = input.suggest_concierge === true;
    message = typeof input.message === "string" ? input.message : "";
    // Missing or malformed suggestions are an empty list, never a reason to
    // retry and never replaced with fixed text.
    suggestions = cleanSuggestions(input.suggestions, audience);
    requestedIds = Array.isArray(input.item_ids)
      ? input.item_ids.filter((id): id is string => typeof id === "string").slice(0, MAX_RECOMMENDED_ITEMS)
      : [];
    modelGuests = typeof input.guest_count === "number" && Number.isInteger(input.guest_count) && input.guest_count >= 1 && input.guest_count <= 5000 ? input.guest_count : null;
    let modelOffer = Array.isArray(input.offer)
      ? input.offer.flatMap((o) => (o && typeof o === "object" && typeof (o as { id?: unknown }).id === "string" ? [{ id: (o as { id: string }).id, reason: cleanReason((o as { reason?: unknown }).reason) }] : [])).slice(0, MAX_LINEUP)
      : [];
    let saidKind = input.offer_kind;
    const said = input.cart_action;
    action = said === "add" || said === "remove" ? said : "none";
    // An older answer that rebuilds the cart: that is a lineup, offered.
    if (said === "replace" && requestedIds.length > 0) {
      modelOffer = requestedIds.map((id) => ({ id, reason: "" }));
      saidKind = "lineup";
    }
    // Block LAUNCH1: a logistics question never changes the cart.
    overridden = action !== "none" && isLogisticsQuestion(lastUser);
    if (overridden) action = "none";
    // Block LAUNCH2: Ask GO only adds what the customer plainly asked for.
    // Anything else it "added" becomes an offer the customer can say yes to,
    // and the model is asked to word it as one.
    converted = action === "add" && (decision.answer !== null || !isDirectAdd(lastUser));
    if (converted) {
      modelOffer = [...requestedIds.map((id) => ({ id, reason: "" })), ...modelOffer];
      action = "none";
    }
    // A turn that answers an offer changes nothing more; the server already did.
    if (decision.answer !== null && action !== "none") action = "none";
    // Adds use only what this party may have; a remove may take out anything.
    unknownIds = action === "add" ? requestedIds.filter((id) => !offerById.has(id)) : [];
    next = applyCartAction(afterDecision, action, requestedIds, action === "remove" ? catalogById : offerById);

    // The offer: real, offerable, not already in the cart, each once.
    const inCart = new Set(next.map((l) => l.id));
    const seenIds = new Set<string>();
    offerUnknown = modelOffer.filter((o) => !offerById.has(o.id)).map((o) => o.id);
    const kind = modelOffer.length > 0 ? offerKindFor(saidKind, modelOffer.length) : null;
    offered = modelOffer.filter((o) => offerById.has(o.id) && !inCart.has(o.id) && !seenIds.has(o.id) && seenIds.add(o.id)).slice(0, kind === "lineup" ? MAX_LINEUP : MAX_CHOICE);
    offerKind = offered.length > 0 ? (kind === "lineup" ? "lineup" : offered.length === 1 ? "single" : "choice") : null;
    if (decision.answer === "unclear") {
      offered = [];
      offerKind = null;
    }

    const emptyAdd = action === "add" && next.length === afterDecision.length;
    const usable = message.trim().length >= MIN_MESSAGE_LENGTH && !emptyAdd;
    if (usable && !overridden && !converted && unknownIds.length === 0 && offerUnknown.length === 0) break;
    console.warn(
      `[recommend] attempt ${attempt}: ${overridden ? "the model changed the cart on a logistics question" : unknownIds.length + offerUnknown.length > 0 ? `${unknownIds.length + offerUnknown.length} id(s) not offerable` : "degenerate response"} (action=${action}, ids=${requestedIds.length}, offer=${modelOffer.length}, stop=${response.stop_reason}, message length ${message.length})`,
    );
    if (overridden) notes = [...baseNotes, "Correction: the customer's last message is a question about logistics. Answer it in two or three plain sentences, set cart_action to none, and do not say anything was added, removed or changed."];
    else if (converted) notes = [...baseNotes, "Correction: the customer did not plainly ask you to add anything, so you may not add. Offer the items instead (offer and offer_kind), keep cart_action none, and end with a question such as 'Want me to add it?'. Do not say anything was added."];
    else if (unknownIds.length + offerUnknown.length > 0) notes = [...baseNotes, `Correction: these ids are not in the catalog above: ${[...unknownIds, ...offerUnknown].slice(0, 10).join(", ")}. Use only exact ids from the catalog above. If nothing there fits, say so plainly and offer nothing.`];
    if (usable && attempt === MAX_ATTEMPTS) break;
  }

  // Block LAUNCH1 and LAUNCH2: what the reply may say after the checks.
  if (overridden) {
    const phone = await companyPhone();
    message = `I kept your cart as it is. Ask me that again, or call or text us${phone ? ` at ${phone}` : ""} and we'll answer it for you.`;
  } else if (action === "add" && unknownIds.length > 0) {
    if (next.length === afterDecision.length) {
      action = "none";
      message = "I couldn't find that one in our catalog for this party. Can you tell me a bit more about what you're after?";
    } else {
      message = `${message.trim()} Not everything you asked for is in our catalog for this party, so your cart shows only what I could add.`;
    }
  } else if (converted && offered.length > 0 && offerKind) {
    // The model kept "adding": the reply offers instead, in plain words.
    const list = offered.map((o) => catalogById.get(o.id)?.name ?? o.id);
    message = offerKind === "single" ? `Here's an idea for your party: ${list[0]}. ${OFFER_QUESTIONS.single}` : `Here are some ideas for your party: ${list.join(", ")}. ${OFFER_QUESTIONS[offerKind]}`;
  } else if (offerUnknown.length > 0 && offered.length === 0 && decision.answer === null) {
    message = "I couldn't find a match for that in our catalog for this party. Can you tell me a bit more about what you're after?";
  }

  if (message.trim().length < MIN_MESSAGE_LENGTH) {
    return res.status(502).json({ error: "Model did not return a usable response" });
  }

  const guestCount = modelGuests ?? storeGuests;
  // The offer as the store shows it: cards with an Add button each. An
  // unclear answer keeps the same offer on the table.
  const offerOut =
    decision.answer === "unclear" && decision.token
      ? publicOffer(decision.token, decision.kind as OfferKind, decision.offeredIds.map((id) => ({ id, reason: decision.reasons.get(id) ?? "" })), catalogById, guestCount)
      : offered.length > 0 && offerKind
        ? publicOffer(signOffer({ kind: offerKind, ids: offered.map((o) => o.id), reasons: offered.map((o) => o.reason) }, secret), offerKind, offered, catalogById, guestCount)
        : null;
  // The cart changed by the customer's yes, a plain add, or a remove.
  const cartAction: CartAction = decision.answer === "accepted" && decision.acceptIds.length > 0 ? "add" : action;
  // What stays the same in every reply: the occasion read from the chat and
  // the guest count, so the store can show them and send them back.
  const common = { suggestConcierge, suggestions, cartAction, guestCount, occasion: occ.occasion, offer: offerOut, offerAnswer: decision.answer, ...(area ? { deliveryArea: publicArea(area) } : {}) };

  const changed = next.length !== current.length || next.some((l) => !current.some((c) => c.id === l.id));
  if (!changed) {
    // The cart is untouched. ready stays false so a store that only knows
    // "ready means a new lineup" keeps the cart it has.
    return res.json({ ready: false, message, ...common, cartAction: "none", suggestConcierge: current.length > 0 || offerOut ? suggestConcierge : false });
  }

  // Block FIX1: the cart's total by the one pricing rule.
  const { total, guestCountNeeded } = cartTotal(next, guestCount);
  const recommended = next.map((l) => catalogById.get(l.id)).filter((item): item is (typeof catalogItems)[number] => item !== undefined);
  logLead(account.id, who, theme, toLeadItems(recommended), total ?? 0, suggestConcierge, occ);

  // What goes back to the customer is the same allowlist the public catalog
  // uses, nothing internal. items is the whole cart after the change; added
  // and removed say what changed.
  const items = next.map((l) => ({ ...toPublicItem(catalogById.get(l.id) as (typeof catalogItems)[number]), quantity: l.quantity }));
  const before = new Set(current.map((l) => l.id));
  const after = new Set(next.map((l) => l.id));
  res.json({
    ready: true,
    message,
    items,
    total,
    ...common,
    added: next.filter((l) => !before.has(l.id)).map((l) => l.id),
    removed: current.filter((l) => !after.has(l.id)).map((l) => l.id),
    ...(guestCountNeeded ? { guestCountNeeded: true } : {}),
  });
});

// Block LAUNCH2. The party's date, when the store sends it: today or later,
// as YYYY-MM-DD. Anything else is ignored.
function eventDateOf(value: unknown): string | null {
  const d = normalizeDate(value);
  if (d === null || d === INVALID) return null;
  const text = d.toISOString().slice(0, 10);
  return text >= todayEastern() ? text : null;
}

type OfferDecision = {
  answer: "accepted" | "declined" | "unclear" | null;
  token: string | null;
  kind: OfferKind | null;
  offeredIds: string[];
  acceptIds: string[];
  reasons: Map<string, string>;
};

// Block LAUNCH2. What the customer said to the offer the store sent back:
// { id, accept: [ids] } from the Add buttons, { id, decline: true }, or just
// { id } (or the id as a string) to read the customer's words. A forged,
// expired or unknown offer is ignored. Only items still offerable to this
// party (age, date) can be accepted.
function decideOnOffer(value: unknown, lastUser: string, secret: string, offerById: Map<string, { id: string; name: string }>): OfferDecision {
  const none: OfferDecision = { answer: null, token: null, kind: null, offeredIds: [], acceptIds: [], reasons: new Map() };
  const raw = typeof value === "string" ? { id: value } : value && typeof value === "object" ? (value as { id?: unknown; accept?: unknown; decline?: unknown; reasons?: unknown }) : null;
  if (!raw || typeof raw.id !== "string" || !secret) return none;
  const read = readOffer(raw.id, secret);
  if (!read) return none;
  const offeredIds = read.ids.filter((id) => offerById.has(id));
  const base = { token: raw.id, kind: read.kind, offeredIds, reasons: new Map(read.ids.map((id, i) => [id, read.reasons[i] ?? ""])) };
  if (Array.isArray(raw.accept)) {
    const wanted = new Set(raw.accept.filter((x): x is string => typeof x === "string"));
    const acceptIds = read.ids.filter((id) => wanted.has(id) && offerById.has(id));
    return { ...base, answer: wanted.size === 0 ? "declined" : "accepted", acceptIds };
  }
  if (raw.decline === true) return { ...base, answer: "declined", acceptIds: [] };
  const items = offeredIds.map((id) => ({ id, name: (offerById.get(id) as { name: string }).name }));
  if (items.length === 0) return none;
  const said = readOfferAnswer(lastUser, { kind: read.kind, items });
  if (said.answer === "all") return { ...base, answer: "accepted", acceptIds: offeredIds };
  if (said.answer === "some") return { ...base, answer: "accepted", acceptIds: said.ids };
  if (said.answer === "no") return { ...base, answer: "declined", acceptIds: [] };
  if (said.answer === "unclear") return { ...base, answer: "unclear", acceptIds: [] };
  return none;
}

// The offer as the store reads it, built field by field.
function publicOffer(id: string, kind: OfferKind, picked: { id: string; reason: string }[], catalogById: Map<string, Item>, guestCount: number | null) {
  const lines = picked.flatMap((p) => {
    const item = catalogById.get(p.id);
    return item ? [{ item, reason: p.reason }] : [];
  });
  const { total, guestCountNeeded } = totalOf(
    lines.map(({ item }) => ({ id: item.id, name: item.name, price: item.price === null ? null : Number(item.price), priceUnit: item.priceUnit, quantity: 1, perGuest: isPerGuestUnit(item.priceUnit) })),
    guestCount,
  );
  return {
    id,
    kind,
    question: OFFER_QUESTIONS[kind],
    items: lines.map(({ item, reason }) => ({ id: item.id, name: item.name, price: item.price === null ? null : Number(item.price), priceUnit: item.priceUnit, photoUrl: item.photoUrl, reason })),
    total,
    ...(guestCountNeeded ? { guestCountNeeded: true } : {}),
  };
}

// Block LAUNCH1. The store may send the event address with an Ask GO message
// (placeId from its suggestions, or typed text). Then the delivery area is
// checked and the reply carries it; without one Ask GO says nothing about
// distance and checkout checks it. Never refuses: a bad address is ignored.
async function askGoArea(accountId: string, body: Record<string, unknown>): Promise<AreaCheck | null> {
  const placeId = typeof body.placeId === "string" && /^[A-Za-z0-9_-]{1,300}$/.test(body.placeId) ? body.placeId : null;
  const text = !placeId && typeof body.address === "string" ? safeInline(body.address, 300) : "";
  if (!placeId && !text) return null;
  const o = await lookupAddress(accountId, placeId ? { placeId } : { text });
  return checkDeliveryArea(accountId, o.kind === "exact" ? o.place : null);
}

// The cart's total by the one pricing rule. A per-guest item with no guest
// count yet is left out of the total, and guestCountNeeded says so.
function totalOf(lines: CartLine[], guests: number | null): { total: number | null; guestCountNeeded: boolean } {
  const items = lines.map((l) => ({ id: l.id, name: l.name, price: l.price, priceUnit: l.priceUnit }));
  const quantities = Object.fromEntries(lines.map((l) => [l.id, l.quantity]));
  try {
    return { total: priceCart({ items, quantities, guestCount: guests }).total, guestCountNeeded: false };
  } catch (err) {
    if (!(err instanceof PricingError)) throw err;
    const rest = items.filter((i) => !isPerGuestUnit(i.priceUnit));
    return { total: rest.length === 0 ? null : priceCart({ items: rest, quantities }).total, guestCountNeeded: true };
  }
}

export default router;
