import { contactParts } from "./inbox.js";

// Block M1. The customer list as a file for Mailchimp: one row per unique
// email, from store accounts, bookings and leads. Pure; the route loads the
// rows. Nothing here writes, and nothing here sends anybody a message.
//
// Left out, and counted so the screen can say so:
//   noEmail   a person staff can only reach by phone (Mailchimp needs an email)
//   optedOut  anyone with a phone on the do-not-text list (STOP, or staff)
// The app keeps no separate list of people who opted out of email, so the
// do-not-text list is the one opt-out there is, and it is honoured here.

export const CONTACT_HEADERS = ["Email Address", "First Name", "Last Name", "Phone Number", "Source", "Status", "Occasion", "Last event date", "Created"];
export const CONTACT_FILTERS = ["all", "booked", "leads"] as const;
export type ContactFilter = (typeof CONTACT_FILTERS)[number];
export const FILTER_LABELS: Record<ContactFilter, string> = { all: "All", booked: "Booked customers only", leads: "Leads not booked" };
export const isContactFilter = (v: unknown): v is ContactFilter => typeof v === "string" && (CONTACT_FILTERS as readonly string[]).includes(v);

export type ContactInput = {
  customers: { name: string | null; email: string; phone: string | null; createdAt: Date }[];
  bookings: { customerName: string | null; email: string | null; phone: string | null; status: string; occasion: string | null; eventDate: Date; createdAt: Date; origin: string | null }[];
  leads: { customerName: string | null; contact: string | null; status: string; source: string; occasion: string | null; createdAt: Date }[];
  // Phones on the do-not-text list, as stored: +1XXXXXXXXXX.
  optedOutPhones: Set<string>;
};

export type ContactRow = { email: string; firstName: string; lastName: string; phone: string; source: string; status: string; occasion: string; lastEventDate: string; created: string; booked: boolean };
export type ContactExport = { rows: ContactRow[]; leftOut: { noEmail: number; optedOut: number } };

const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]+$/;
const cleanEmail = (e: string | null | undefined): string | null => {
  const t = (e ?? "").trim().toLowerCase();
  return t !== "" && t.length <= 254 && EMAIL.test(t) ? t : null;
};
// Ten digits for a US number, else null.
export const tenDigits = (p: string | null | undefined): string | null => {
  const d = (p ?? "").replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? ten : null;
};
const day = (d: Date) => d.toISOString().slice(0, 10);
const SOURCE_WORDS: Record<string, string> = { "ask-go": "Ask GO", website: "Website", storefront: "Store", concierge: "Talk to us", manual: "Staff" };
const sourceWord = (s: string) => SOURCE_WORDS[s] ?? s;

// "Dana Lee" is Dana and Lee; "Mary Ann Smith" is Mary and Ann Smith; one
// word is a first name.
export function splitName(name: string | null | undefined): { first: string; last: string } {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

type Person = {
  email: string | null;
  phones: Set<string>;
  account: ContactInput["customers"][number] | null;
  bookings: ContactInput["bookings"];
  leads: ContactInput["leads"];
};

export function buildContacts(input: ContactInput, filter: ContactFilter): ContactExport {
  const byEmail = new Map<string, Person>();
  const phoneOnly = new Map<string, Person>();
  const unreachable: Person[] = [];
  const person = (email: string | null, phone: string | null): Person | null => {
    if (email) {
      let p = byEmail.get(email);
      if (!p) byEmail.set(email, (p = { email, phones: new Set(), account: null, bookings: [], leads: [] }));
      if (phone) p.phones.add(phone);
      return p;
    }
    // No email and no phone: a record nobody else can be matched to. Each
    // one counts as a person left out for having no email.
    if (!phone) {
      const lone: Person = { email: null, phones: new Set(), account: null, bookings: [], leads: [] };
      unreachable.push(lone);
      return lone;
    }
    let p = phoneOnly.get(phone);
    if (!p) phoneOnly.set(phone, (p = { email: null, phones: new Set([phone]), account: null, bookings: [], leads: [] }));
    return p;
  };
  for (const c of input.customers) {
    const p = person(cleanEmail(c.email), tenDigits(c.phone));
    if (p) p.account = c;
  }
  for (const b of input.bookings) person(cleanEmail(b.email), tenDigits(b.phone))?.bookings.push(b);
  for (const l of input.leads) {
    const parts = contactParts(l.contact);
    person(cleanEmail(parts.email), parts.phone)?.leads.push(l);
  }
  // Somebody known by phone alone who is also known by email under the same
  // phone is the same person and is not counted as missing an email.
  const phonesWithEmail = new Set([...byEmail.values()].flatMap((p) => [...p.phones]));
  const isBooked = (p: Person) => p.bookings.some((b) => b.status !== "Cancelled");
  const inFilter = (p: Person) => filter === "all" || (filter === "booked" ? isBooked(p) : !isBooked(p));
  const optedOut = (p: Person) => [...p.phones].some((ph) => input.optedOutPhones.has(`+1${ph}`));

  const leftOut = { noEmail: 0, optedOut: 0 };
  for (const p of phoneOnly.values()) if (inFilter(p) && ![...p.phones].some((ph) => phonesWithEmail.has(ph))) leftOut.noEmail += 1;
  for (const p of unreachable) if (inFilter(p)) leftOut.noEmail += 1;

  const rows: ContactRow[] = [];
  for (const p of byEmail.values()) {
    if (!inFilter(p)) continue;
    if (optedOut(p)) {
      leftOut.optedOut += 1;
      continue;
    }
    const live = p.bookings.filter((b) => b.status !== "Cancelled").sort((a, b) => b.eventDate.getTime() - a.eventDate.getTime());
    const newestBooking = [...p.bookings].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
    const newestLead = [...p.leads].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
    const oldestLead = [...p.leads].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null;
    const name = splitName(p.account?.name || newestBooking?.customerName || newestLead?.customerName);
    const phone = tenDigits(p.account?.phone) ?? tenDigits(newestBooking?.phone) ?? [...p.phones][0] ?? "";
    const created = [p.account?.createdAt, ...p.bookings.map((b) => b.createdAt), ...p.leads.map((l) => l.createdAt)].filter((d): d is Date => d instanceof Date).sort((a, b) => a.getTime() - b.getTime())[0];
    rows.push({
      email: p.email as string,
      firstName: name.first,
      lastName: name.last,
      phone,
      // Where they first came from: the first lead's source, else how the
      // booking was made, else a store account.
      source: oldestLead ? sourceWord(oldestLead.source) : newestBooking ? (newestBooking.origin === "storefront" ? "Store" : "Staff") : "Store account",
      status: live.length > 0 ? "Booked" : p.bookings.length > 0 ? "Cancelled" : newestLead ? newestLead.status : "Account only",
      occasion: live[0]?.occasion || newestBooking?.occasion || newestLead?.occasion || "",
      lastEventDate: live[0] ? day(live[0].eventDate) : "",
      created: created ? day(created) : "",
      booked: live.length > 0,
    });
  }
  rows.sort((a, b) => a.email.localeCompare(b.email));
  return { rows, leftOut };
}

export const contactCells = (r: ContactRow): string[] => [r.email, r.firstName, r.lastName, r.phone, r.source, r.status, r.occasion, r.lastEventDate, r.created];

// One sentence for the screen and the activity history.
export function leftOutSentence(leftOut: ContactExport["leftOut"]): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (leftOut.noEmail === 0 && leftOut.optedOut === 0) return "Nobody was left out.";
  return `Left out: ${n(leftOut.noEmail, "person", "people")} with no email, ${n(leftOut.optedOut, "person", "people")} who opted out.`;
}
