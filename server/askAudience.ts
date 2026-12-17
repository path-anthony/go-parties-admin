import { audienceOf } from "./askSuggestions.js";

// Block LAUNCH1. Who an item suits, and which items Ask GO may offer for this
// party. Pure. Enforced on the server: an item the party may not have is left
// out of the catalog the model sees and cannot be added to the cart, so the
// prompt's own rule is never the only guard.

export const AUDIENCES = ["all_ages", "kids", "teens_adults", "adults_only"] as const;
export type ItemAudience = (typeof AUDIENCES)[number];
export const AUDIENCE_LABELS: Record<ItemAudience, string> = { all_ages: "All ages", kids: "Kids", teens_adults: "Teens and adults", adults_only: "Adults only (21+)" };
export const isAudience = (v: unknown): v is ItemAudience => typeof v === "string" && (AUDIENCES as readonly string[]).includes(v);
export const audienceOfItem = (v: string | null | undefined): ItemAudience => (isAudience(v) ? v : "all_ages");

// The guest of honor's age when the customer gives a child's or teen's age:
// "my 6 year old", "turning 7", "his 5th birthday", "ages 5 to 8", "sweet 16".
// Only 1 to 20 counts; "my 40th" is not a child's age.
const AGE_PATTERNS = [
  /\b(\d{1,2})[ -]?(?:years?|yrs?)[ -]?olds?\b/i,
  /\bturn(?:s|ing)\s+(\d{1,2})\b/i,
  /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:birthday|bday)\b/i,
  /\bage[sd]?\s+(\d{1,2})\b/i,
];
export function childAgeOf(text: string): number | null {
  if (/\bsweet\s*(16|sixteen)\b/i.test(text)) return 16;
  for (const re of AGE_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 20) return n;
    }
  }
  return null;
}

export type PartyAudience = { kidsParty: boolean; childAge: number | null; allowed: ItemAudience[] };

// What this party may be offered, from the customer's own words and the
// occasion they picked.
// - A child under 13: All ages and Kids only.
// - Any other kids party, or a teen under 21: nothing Adults only.
// - Otherwise everything, and the prompt matches items to the ages.
export function partyAudience(customerText: string): PartyAudience {
  const childAge = childAgeOf(customerText);
  const kidsParty = audienceOf(customerText) === "kids" || (childAge !== null && childAge < 13);
  let allowed: ItemAudience[] = [...AUDIENCES];
  if (childAge !== null && childAge < 13) allowed = ["all_ages", "kids"];
  else if (kidsParty || (childAge !== null && childAge < 21)) allowed = ["all_ages", "kids", "teens_adults"];
  return { kidsParty, childAge, allowed };
}

export const mayOffer = (party: PartyAudience, itemAudience: string | null | undefined) => party.allowed.includes(audienceOfItem(itemAudience));
