import { createHmac, timingSafeEqual } from "node:crypto";

// Block LAUNCH2. Ask GO suggests, the customer decides. Ask GO never puts an
// item in the cart on its own: it OFFERS items (one, a choice of up to four,
// or a whole first lineup) and the customer's next message, or the store's
// Add buttons, decide. Pure.
//
// An offer travels with the conversation as a signed id: the items and the
// kind, with an HMAC, so the store can send it back and nobody can forge an
// offer the server did not make. Nothing is stored.

export type OfferKind = "single" | "choice" | "lineup";
export const MAX_CHOICE = 4;
export const MAX_LINEUP = 20;
export const OFFER_TTL_MS = 24 * 3_600_000;

export const OFFER_QUESTIONS: Record<OfferKind, string> = {
  single: "Want me to add it?",
  choice: "Would any of these work for your party?",
  lineup: "Want me to add these to your cart?",
};

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sig = (body: string, secret: string) => createHmac("sha256", `ask-go-offer:${secret}`).update(body).digest("base64url").slice(0, 32);

export function signOffer(offer: { kind: OfferKind; ids: string[]; reasons?: string[] }, secret: string, now = new Date()): string {
  const body = b64(JSON.stringify({ k: offer.kind, i: offer.ids, r: (offer.reasons ?? []).map((r) => r.slice(0, 140)), t: now.getTime() }));
  return `${body}.${sig(body, secret)}`;
}

// The offer the id names, or null when it is malformed, forged or expired.
export function readOffer(id: unknown, secret: string, now = new Date()): { kind: OfferKind; ids: string[]; reasons: string[] } | null {
  if (typeof id !== "string" || id.length > 12000) return null;
  const [body, mac] = id.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sig(body, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { k?: unknown; i?: unknown; r?: unknown; t?: unknown };
    if (p.k !== "single" && p.k !== "choice" && p.k !== "lineup") return null;
    if (!Array.isArray(p.i) || !p.i.every((x) => typeof x === "string") || p.i.length === 0 || p.i.length > MAX_LINEUP) return null;
    if (typeof p.t !== "number" || now.getTime() - p.t > OFFER_TTL_MS || p.t - now.getTime() > 60_000) return null;
    const reasons = Array.isArray(p.r) ? p.r.map((x) => (typeof x === "string" ? x : "")) : [];
    return { kind: p.k, ids: p.i as string[], reasons };
  } catch {
    return null;
  }
}

// What the customer's words say about the offer on the table.
//   all      yes to everything offered (a yes to one item, or to a lineup)
//   some     the items they picked ("the second one", "the unicorn one")
//   no       no to the offer
//   unclear  a yes to a choice without saying which, or a hedge: ask once
//   other    not an answer to the offer (a new question or request)
export type OfferAnswer = { answer: "all" } | { answer: "some"; ids: string[] } | { answer: "no" } | { answer: "unclear" } | { answer: "other" };

const YES = /^(yes|yeah|yea|yep|yup|ya|sure|ok|okay|k|absolutely|definitely|of course|sounds (good|great|perfect)|perfect|great|looks? (good|great|perfect)|love (it|that|them)|please( do)?|do it|let'?s do (it|that|them)|go ahead|go for it|add (it|them|those|these|that|all|both|everything)|i'?ll take (it|them|those|that)|we'?ll take (it|them|those|that)|that works|those work|works for me|book (it|them))\b/i;
const NO = /^(no|nope|nah|not that|not those|not really|no thanks|no thank you|none|neither|pass|skip|i'?ll pass|we'?ll pass|not for us|not this time)\b|\b(something else|anything else|other options|different (one|ones|option|options)|none of (them|these|those)|not that one|not those)\b/i;
const ALL = /\b(all|both|everything|all of (them|those|these)|them all|the whole (thing|lineup|list))\b/i;
const EXCEPT = /\b(except|but not|without|minus|other than)\b/i;
const HEDGE = /\b(maybe|not sure|unsure|hmm+|idk|i don'?t know|depends|which (one|is better)|what'?s the difference|thinking)\b/i;
const ORDINALS: [RegExp, number | "last"][] = [
  [/\b(first|1st|#1|number (1|one)|no\.? ?1|option (1|one))\b/i, 0],
  [/\b(second|2nd|two|#2|number 2|no\.? ?2|option 2)\b/i, 1],
  [/\b(third|3rd|three|#3|number 3|no\.? ?3|option 3)\b/i, 2],
  [/\b(fourth|4th|four|#4|number 4|no\.? ?4|option 4)\b/i, 3],
  [/\b(last( one)?)\b/i, "last"],
];
const COMMON = new Set(["the", "and", "with", "for", "set", "package", "station", "machine", "rental", "party", "large", "small", "giant", "mini", "kids", "of", "to", "in", "on", "an", "or", "it", "is", "me", "we", "us", "no", "ok", "go", "up", "at", "by", "one", "two", "all", "but", "not", "yes", "just", "only"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !COMMON.has(w));

// The items a message names: by number ("the second one") or by a word that
// is in that item's name and not in every offered name ("the unicorn one").
export function pickedFrom(text: string, items: { id: string; name: string }[]): string[] {
  const picked = new Set<string>();
  for (const [re, at] of ORDINALS) {
    if (!re.test(text)) continue;
    const i = at === "last" ? items.length - 1 : at;
    if (items[i]) picked.add(items[i].id);
  }
  // Bare numbers ("1 and 3") count only in a short answer, so "15 kids"
  // never picks anything.
  if (text.trim().split(/\s+/).length <= 5) {
    for (const m of text.matchAll(/(?:^|[\s,#])([1-4])(?=$|[\s,.!])/g)) {
      const i = Number(m[1]) - 1;
      if (items[i]) picked.add(items[i].id);
    }
  }
  const said = new Set(words(text));
  const shared = items.length > 1 ? new Set(words(items[0].name).filter((w) => items.every((it) => words(it.name).includes(w)))) : new Set<string>();
  for (const it of items) {
    if (text.toLowerCase().includes(it.name.toLowerCase())) picked.add(it.id);
    else if (words(it.name).some((w) => !shared.has(w) && said.has(w))) picked.add(it.id);
  }
  return items.map((i) => i.id).filter((id) => picked.has(id));
}

export function readOfferAnswer(text: string, offer: { kind: OfferKind; items: { id: string; name: string }[] }): OfferAnswer {
  const t = text.trim();
  const yes = YES.test(t);
  const no = NO.test(t);
  const picked = pickedFrom(t, offer.items);
  if (yes && EXCEPT.test(t) && picked.length > 0) {
    const keep = offer.items.map((i) => i.id).filter((id) => !picked.includes(id));
    return keep.length > 0 ? { answer: "some", ids: keep } : { answer: "no" };
  }
  if (no && !yes && picked.length === 0) return { answer: "no" };
  if (picked.length > 0 && !no) return picked.length === offer.items.length ? { answer: "all" } : { answer: "some", ids: picked };
  if (!no && ALL.test(t) && t.split(/\s+/).length <= 6) return { answer: "all" };
  if (yes && !no) {
    if (offer.kind !== "choice" || offer.items.length === 1 || ALL.test(t)) return { answer: "all" };
    return { answer: "unclear" };
  }
  if (no) return { answer: "no" };
  if (t.split(/\s+/).length <= 6 && HEDGE.test(t)) return { answer: "unclear" };
  return { answer: "other" };
}

// Whether the customer plainly told Ask GO to add a specific thing ("add a
// photo booth", "put the slide in", "can you add a bounce house"). A request
// for ideas ("add some games", "what about a photo booth?", "do you have
// cartoon inflatables?") is not: those get offers.
const DIRECT_ADD = /\b(add|adding|put|throw in|toss in|include|i'?ll take|we'?ll take|book)\b/i;
const VAGUE = /\b(some|a few|a couple|more|other|options?|ideas?|stuff|things|anything|something|whatever|recommend|suggest|what about|how about|do you have|any)\b/i;
export function isDirectAdd(text: string): boolean {
  return DIRECT_ADD.test(text) && !VAGUE.test(text);
}

// The kind for what the model offered.
export function offerKindFor(said: unknown, count: number): OfferKind {
  if (said === "lineup") return "lineup";
  return count === 1 ? "single" : "choice";
}

// A short reason, one plain line.
export function cleanReason(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u2014\u2013]/g, ",").replace(/\s+/g, " ").trim().slice(0, 140);
}
