import { Prisma } from "../../src/generated/prisma/client.js";
import { type AreaCheck, checkDeliveryArea, milesText, publicArea } from "../deliveryArea.js";
import { Router } from "express";
import { getDefaultAccount } from "../account.js";
import { parseAddonSelections } from "../addons.js";
import { currentCustomer, phoneRefusal, usPhoneDigits } from "../customerAuth.js";
import { botCheck } from "../botCheck.js";
import { createDirectBooking, MAX_UNITS_PER_BOOKING, type HoldSignature } from "../directBooking.js";
import { isInvalidDelivery, parseDelivery } from "../delivery.js";
import { NOT_EXACT_MESSAGE, lookupAddress, type ExactPlace } from "../addressLookup.js";
import { prettyPhone } from "../messageContext.js";
import { safeInline, stripControl } from "../sanitize.js";
import { getSettings, reviewRulesOf } from "../settings.js";
import { reviewDecision } from "../review.js";
import { needsCrew } from "../gigs.js";
import { baseTier, tier1Amount } from "../tiers.js";
import { parseGuestCount } from "../packagePricing.js";
import { refundDaily, takeDaily } from "../usage.js";
import { prisma } from "../db.js";
import { BALANCE_PREFERENCES } from "../../src/lib/bookingStatus.js";
import { canonicalOccasion } from "../../src/lib/occasions.js";
import { INVALID, looksLikeEmail, normalizeDate, normalizeText, splitContact, todayEastern } from "../validate.js";

const MAX_ADDRESS_LENGTH = 300;
const MAX_NAME_LENGTH = 100;
const MAX_TIME_LENGTH = 60;
// Block FIX1: the item cap is a setting (Booking rules, "Most items in one
// booking", default 40); this is only the ceiling it may be set to.
const MAX_ITEMS_CEILING = 50;

const router = Router();

// Contact comes one of two ways. phone and email as separate fields, both
// required, is the contract. A single legacy "contact" is still accepted
// and sorted into phone or email by shape (the other side stays null), so
// a storefront build that still sends one field keeps working until it
// collects both. Sending phone or email means both must be present. A
// signed-in customer can leave all of it out and their account fills it.
//
// Whatever arrives is capped and stripped of control characters before it is
// stored: these values are shown to staff and used as the recipient of texts
// and emails. On the public form (strict) they also have to look like a phone
// number and an email address, so a booking can't be made with junk in them.
const MAX_PHONE_LENGTH = 40;
const MAX_EMAIL_LENGTH = 200;

function resolveContact(
  body: Record<string, unknown>,
  fallback: { phone: string; email: string } | null,
  strict = false,
): { phone: string | null; email: string | null } | string {
  if ("phone" in body || "email" in body) {
    if ((typeof body.phone === "string" && body.phone.length > 200) || (typeof body.email === "string" && body.email.length > 400)) return "phone or email is too long";
    const phone = stripControl(normalizeText(body.phone), MAX_PHONE_LENGTH) || null;
    const email = stripControl(normalizeText(body.email), MAX_EMAIL_LENGTH) || null;
    if (!phone || !email) return "phone and email are both required";
    if (strict) {
      const digits = phone.replace(/\D/g, "").length;
      if (digits < 7 || digits > 15) return "phone must be a phone number";
      if (!looksLikeEmail(email)) return "email must be an email address";
    }
    return { phone, email };
  }
  const contact = stripControl(normalizeText(body.contact), MAX_EMAIL_LENGTH) || null;
  if (contact) return splitContact(contact);
  if (fallback) return fallback;
  return "phone and email are required";
}

// The tier 2 signature as the storefront sends it with the hold: the typed
// name (first and last), an optional second signer, consent, and the quote it
// was given on.
function resolveSignature(value: unknown): HoldSignature | null | string {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "signature must be an object";
  const s = value as Record<string, unknown>;
  const fullName = typeof s.fullName === "string" ? safeInline(s.fullName, 120).replace(/\s+/g, " ") : "";
  if (fullName.length < 3 || !fullName.includes(" ")) return "Type your full name, first and last, to sign.";
  let additionalSignerName: string | null = null;
  if (s.additionalSignerName !== undefined && s.additionalSignerName !== null && s.additionalSignerName !== "") {
    if (typeof s.additionalSignerName !== "string") return "additionalSignerName must be text";
    additionalSignerName = safeInline(s.additionalSignerName, 120) || null;
  }
  if (s.esignConsent !== true) return "You need to consent to sign electronically to continue.";
  if (typeof s.contentHash !== "string" || !/^[a-f0-9]{16,128}$/i.test(s.contentHash)) return "signature.contentHash must be the quote's hash";
  if (typeof s.quoteId !== "string" || s.quoteId === "" || s.quoteId.length > 60) return "signature.quoteId must be the quote id";
  return { fullName, additionalSignerName, contentHash: s.contentHash, quoteId: s.quoteId };
}

function optionalText(value: unknown, max: number): string | null | typeof INVALID {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return INVALID;
  const text = value.trim();
  if (text === "") return null;
  return text.length <= max ? text : INVALID;
}

// Optional. A group (Wedding) or sub-occasion, in the known spelling.
function resolveOccasion(body: Record<string, unknown>): string | null | typeof INVALID {
  const { occasion } = body;
  if (occasion === undefined || occasion === null || occasion === "") return null;
  if (typeof occasion !== "string") return INVALID;
  return canonicalOccasion(occasion) ?? INVALID;
}

function resolveBalancePreference(body: Record<string, unknown>): string | typeof INVALID {
  const { balancePaymentPreference: pref } = body;
  if (pref === undefined || pref === null || pref === "") return "Manual";
  return typeof pref === "string" && (BALANCE_PREFERENCES as readonly string[]).includes(pref) ? pref : INVALID;
}

// itemId (one item) is the original contract and keeps working as is.
// itemIds (several) is additive. Sending both is ambiguous, so it's
// refused rather than merged.
export function resolveItemIds(body: Record<string, unknown>, maxItems = MAX_ITEMS_CEILING): string[] | string {
  const { itemId, itemIds } = body;
  if (itemIds !== undefined && itemId !== undefined) return "send itemId or itemIds, not both";
  if (itemIds !== undefined) {
    if (!Array.isArray(itemIds) || itemIds.length === 0 || !itemIds.every((id): id is string => typeof id === "string" && id !== "")) {
      return "itemIds must be a non-empty array of item ids";
    }
    const unique = [...new Set(itemIds)];
    if (unique.length > maxItems) return tooManyItems(maxItems);
    return unique;
  }
  if (typeof itemId === "string" && itemId !== "") return [itemId];
  return "itemId or itemIds is required";
}

// Block FIX1: a plain sentence a customer can act on.
export const tooManyItems = (max: number) => `A booking can have up to ${max} items. Remove some, or call or text us and we'll put it together with you.`;

// Block FIX1. Units per item, { [itemId]: number }, for the items being
// booked. Optional; missing means one of each. The storefront and the staff
// screen send the same shape.
export function parseQuantities(value: unknown, itemIds: string[]): Record<string, number> | string {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return "quantities must be { [itemId]: number }";
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(value as Record<string, unknown>)) {
    if (!itemIds.includes(id)) return "quantities can only name items being booked";
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_UNITS_PER_BOOKING) return `each quantity must be a whole number from 1 to ${MAX_UNITS_PER_BOOKING}`;
    out[id] = n;
  }
  return out;
}

// Optional. When present it has to be a real Published package on the
// account, and the items being booked have to be exactly the package's
// items (no extras, none missing), so the bundle price can't be applied
// to a different cart. The package's quantities then decide how many
// units of each item are held, and its price is the booking's total.
function resolvePackageId(body: Record<string, unknown>): string | null | typeof INVALID {
  const { packageId } = body;
  if (packageId === undefined || packageId === null) return null;
  return typeof packageId === "string" && packageId !== "" ? packageId : INVALID;
}

// Public, no session required, rate limited where it's mounted. A customer
// books one or more specific items for one date. One free unit per item
// (or, from a package, the package's quantity of each) is picked and locked
// (SKIP LOCKED) inside the same transaction that writes the Booking, its
// BookingUnit rows, and the CRM Lead: either every item gets its units or
// the whole request rolls back with nothing booked, and two requests racing
// for the last unit of any item can't both succeed. If a customer session
// is present the booking is attached to that account and name, phone, and
// email default from it.
//
// addons is optional: { [itemId]: [addonId, ...] }. Every addon has to
// belong to the item it's sent under, a group takes one choice, and an
// item's required groups have to be answered or the booking is refused.
// Each chosen option's price delta (times the units held of that item) is
// added to the total, and the choices are stored as BookingAddon rows with
// their names, so they read as choices in the admin, not as a bigger number.
router.post("/", botCheck("direct-booking"), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;

  const customer = await currentCustomer(req);
  // Block A5: with "Require an account to book" on, a guest is turned away
  // before anything else is read. Staff bookings never come through here.
  const account = await getDefaultAccount();
  const settings = await getSettings(account.id);
  if (settings.requireCustomerAccount && !customer) {
    return res.status(401).json({ error: "Please sign in or create an account to book.", reason: "account-required" });
  }
  // Names and free text from the public form are cleaned before they are
  // stored, because they end up in texts and emails we send: no links, no
  // control characters, a sane length.
  const name = safeInline(normalizeText(body.customerName), MAX_NAME_LENGTH) || (customer?.name ? safeInline(customer.name, MAX_NAME_LENGTH) : null) || null;
  if (!name) {
    return res.status(400).json({
      error: customer ? "customerName is required the first time; it's saved to your account after that" : "customerName is required",
    });
  }
  const contact = resolveContact(body, customer ? { phone: customer.phone, email: customer.email } : null, true);
  if (typeof contact === "string") {
    return res.status(400).json({ error: contact });
  }
  // Block F2: the store must send a real US phone, whether it was typed or
  // came from the account. Staff bookings never come through here.
  if (!usPhoneDigits(contact.phone)) return res.status(400).json(phoneRefusal);
  const itemIds = resolveItemIds(body, settings.maxItemsPerBooking);
  if (typeof itemIds === "string") {
    return res.status(400).json({ error: itemIds, reason: itemIds.startsWith("A booking can have up to") ? "too-many-items" : "items-invalid", max: settings.maxItemsPerBooking });
  }
  // Block FIX1: units per item, the same shape staff send.
  const quantities = parseQuantities(body.quantities, itemIds);
  if (typeof quantities === "string") return res.status(400).json({ error: quantities, reason: "quantity-invalid", field: "quantities" });
  const date = normalizeDate(body.eventDate);
  if (date === null || date === INVALID) {
    return res.status(400).json({ error: "eventDate is required and must be a valid YYYY-MM-DD date" });
  }
  const dateText = date.toISOString().slice(0, 10);
  if (dateText < todayEastern()) {
    return res.status(400).json({ error: "eventDate can't be in the past" });
  }
  const address = optionalText(body.address, MAX_ADDRESS_LENGTH);
  if (address === INVALID) {
    return res.status(400).json({ error: `address must be text up to ${MAX_ADDRESS_LENGTH} characters` });
  }
  const eventTime = optionalText(body.eventTime, MAX_TIME_LENGTH);
  if (eventTime === INVALID) {
    return res.status(400).json({ error: `eventTime must be text up to ${MAX_TIME_LENGTH} characters` });
  }
  const cleanAddress = address === null ? null : safeInline(address, MAX_ADDRESS_LENGTH) || null;
  const cleanTime = eventTime === null ? null : safeInline(eventTime, MAX_TIME_LENGTH) || null;
  // Block A5: the customer's home address (saved to the account when it has
  // none) and whether the event is at home, kept on the booking for the record.
  const homeAddress = optionalText(body.homeAddress, MAX_ADDRESS_LENGTH);
  if (homeAddress === INVALID) return res.status(400).json({ error: `homeAddress must be text up to ${MAX_ADDRESS_LENGTH} characters` });
  const cleanHome = homeAddress === null ? null : safeInline(homeAddress, MAX_ADDRESS_LENGTH) || null;
  if (body.eventAddressSameAsHome !== undefined && typeof body.eventAddressSameAsHome !== "boolean") return res.status(400).json({ error: "eventAddressSameAsHome must be true or false" });
  const eventAddressSameAsHome = body.eventAddressSameAsHome === true;
  const selections = parseAddonSelections(body.addons, itemIds);
  if (typeof selections === "string") {
    return res.status(400).json({ error: selections, reason: "addon-invalid" });
  }
  const packageId = resolvePackageId(body);
  if (packageId === INVALID) {
    return res.status(400).json({ error: "packageId must be a package id" });
  }

  const occasion = resolveOccasion(body);
  if (occasion === INVALID) {
    return res.status(400).json({ error: "occasion must be a known occasion, like Wedding or Sweet 16" });
  }
  const balancePaymentPreference = resolveBalancePreference(body);
  if (balancePaymentPreference === INVALID) {
    return res.status(400).json({ error: `balancePaymentPreference must be one of ${BALANCE_PREFERENCES.join(", ")}` });
  }
  if (body.agreedToPolicy !== undefined && typeof body.agreedToPolicy !== "boolean") {
    return res.status(400).json({ error: "agreedToPolicy must be true or false" });
  }
  // Block T1: the tier the storefront was told, the tier 2 signature and
  // the delivery location, each optional and checked for shape here.
  let tier: 1 | 2 | 3 | null = null;
  if (body.tier !== undefined && body.tier !== null) {
    if (body.tier !== 1 && body.tier !== 2 && body.tier !== 3) return res.status(400).json({ error: "tier must be 1, 2 or 3" });
    tier = body.tier;
  }
  const signature = resolveSignature(body.signature);
  if (typeof signature === "string") return res.status(400).json({ error: signature, reason: "signature-invalid" });
  // Block A8: the guest count for a per-guest package.
  const guestCount = parseGuestCount(body.guestCount);
  if (typeof guestCount === "string") return res.status(400).json({ error: guestCount, reason: "guest-count-invalid" });
  const delivery = parseDelivery(body.delivery);
  if (isInvalidDelivery(delivery)) return res.status(400).json({ error: delivery.invalid, reason: "delivery-invalid" });
  // Block A9: the exact address. The home address first (sent by a signed-
  // in customer who has none yet), then the event address: the customer's
  // verified home when the event is at home, else the place the storefront
  // picked, else the typed text. A clear "not exact" refuses the hold;
  // "unavailable" (no key, Google down, the daily cap) keeps today's
  // behaviour: the address as sent, marked not checked with the reason.
  const now = new Date();
  let homePlace: ExactPlace | null = null;
  let homeText = cleanHome;
  const savingHome = !!(customer && cleanHome && !customer.homeAddress);
  if (savingHome) {
    const h = await lookupAddress(account.id, { text: cleanHome }, now);
    if (h.kind === "not-exact") return res.status(400).json({ error: NOT_EXACT_MESSAGE, reason: "address-not-exact", field: "homeAddress" });
    if (h.kind === "exact") {
      homePlace = h.place;
      homeText = h.place.formattedAddress;
    }
  }
  let place: ExactPlace | null = null;
  let addressCheckReason: string | null = null;
  let addressForBooking = delivery ? delivery.formattedAddress : cleanAddress;
  if (eventAddressSameAsHome && customer?.homePlaceId && customer.homeAddress && customer.homeLat !== null && customer.homeLng !== null) {
    place = { placeId: customer.homePlaceId, formattedAddress: customer.homeAddress, lat: customer.homeLat, lng: customer.homeLng, components: (customer.homeComponents ?? { streetNumber: "", route: "", city: "", state: "", zip: "" }) as ExactPlace["components"] };
  } else if (eventAddressSameAsHome && homePlace) {
    place = homePlace;
  } else if (eventAddressSameAsHome && (customer?.homeAddress || homeText)) {
    addressForBooking = customer?.homeAddress ?? homeText;
  }
  if (!place && (delivery || addressForBooking)) {
    const o = await lookupAddress(account.id, delivery ? { placeId: delivery.placeId } : { text: addressForBooking }, now);
    if (o.kind === "not-exact") return res.status(400).json({ error: NOT_EXACT_MESSAGE, reason: "address-not-exact", field: "address" });
    if (o.kind === "exact") place = o.place;
    else addressCheckReason = o.reason;
  }
  if (place) addressForBooking = place.formattedAddress;

  // Site-wide cap on storefront bookings per day. Staff bookings are not
  // counted or limited. A slot is taken here in one atomic step (so a burst
  // of requests cannot all slip under the cap) and given back below if no
  // booking or design request came of it.
  if (!(await takeDaily(account.id, "direct_booking", settings.directBookingDailyCap))) {
    const phone = prettyPhone(settings.rushContactPhone ?? process.env.TWILIO_PHONE_NUMBER);
    console.warn("[bookings] storefront daily cap reached");
    return res.status(429).json({
      error: `We're taking bookings by phone for the rest of today. Call or text us${phone ? ` at ${phone}` : ""}.`,
      reason: "daily-cap",
    });
  }

  let result: Awaited<ReturnType<typeof createDirectBooking>>;
  try {
    result = await createDirectBooking({
      staff: false,
      occasion,
      balancePaymentPreference,
      agreed: body.agreedToPolicy === true,
      name,
      contact,
      customer: customer ? { id: customer.id, name: customer.name } : null,
      itemIds,
      quantities,
      date,
      dateText,
      eventTime: cleanTime,
      address: addressForBooking,
      selections,
      packageId,
      // Kept with the agreement: who ticked the box, as far as the request shows.
      request: { ip: req.ip, userAgent: req.get("user-agent") },
      tier,
      signature,
      delivery,
      place,
      addressCheckReason,
      eventAddressSameAsHome,
      guestCount,
    });
  } catch (err) {
    await refundDaily(account.id, "direct_booking").catch(() => undefined);
    throw err;
  }
  if (result.status !== 201 && result.status !== 202) await refundDaily(account.id, "direct_booking");
  // Block A5: a home address sent with a good hold is kept on the account
  // when it had none. Never overwrites one the customer already set.
  if (customer && savingHome && homeText && (result.status === 201 || result.status === 202)) {
    const home = { homeAddress: homeText, homePlaceId: homePlace?.placeId ?? null, homeLat: homePlace?.lat ?? null, homeLng: homePlace?.lng ?? null, homeComponents: homePlace ? (homePlace.components as unknown as Prisma.InputJsonObject) : Prisma.DbNull, homeCheckedAt: homePlace ? now : null };
    await prisma.customer.updateMany({ where: { id: customer.id, homeAddress: null }, data: home }).catch(() => undefined);
  }
  res.status(result.status).json(result.body);
});

export default router;

// The admin's New booking: the same booking, taken on a customer's behalf
// by staff. It goes through createDirectBooking, so the unit locks, crew
// checks, add-on rules, lead and RUSH flag are the storefront's exactly.
// Differences: it needs the admin session (mounted behind it), it adds a
// quantity per item, it can attach an existing customer's account (found
// with GET /api/customers?q=) or take contact details inline with no
// account, and it can confirm a price other than the computed one.
export const staffBookingRouter = Router();

// Block F3b. What the Review step of New booking shows before anything is
// made: the retainer, whether the customer gets the short policy or the
// contract and why, and whether the order goes to review instead. The same
// rules the booking itself runs (reviewDecision, baseTier); nothing is
// written and nothing is held.
staffBookingRouter.post("/preview", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const account = await getDefaultAccount();
  const itemIds = Array.isArray(body.itemIds) ? body.itemIds.filter((id): id is string => typeof id === "string").slice(0, 60) : [];
  const total = typeof body.total === "number" && Number.isFinite(body.total) && body.total >= 0 ? Math.round(body.total * 100) / 100 : null;
  const occasion = typeof body.occasion === "string" && body.occasion !== "" ? canonicalOccasion(body.occasion) : null;
  const converting = body.converting === true;
  const [settings, items, pkg] = await Promise.all([
    getSettings(account.id),
    prisma.item.findMany({ where: { id: { in: itemIds }, accountId: account.id }, select: { name: true, skills: true } }),
    typeof body.packageId === "string" && body.packageId !== "" ? prisma.package.findFirst({ where: { id: body.packageId, accountId: account.id }, select: { occasions: true } }) : Promise.resolve(null),
  ]);
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  // Block LAUNCH1: the delivery area for the typed address, a warning only.
  const addressText = typeof body.address === "string" ? safeInline(body.address, MAX_ADDRESS_LENGTH) : "";
  const found = addressText ? await lookupAddress(account.id, { text: addressText }) : null;
  const area = found ? await checkDeliveryArea(account.id, found.kind === "exact" ? found.place : null) : null;
  const review = converting ? { reasons: [], sentence: null } : reviewDecision({ total, occasion, packageOccasions: pkg?.occasions ?? [], rules: reviewRulesOf(settings) });
  const crewedItems = items.filter((i) => needsCrew(i)).map((i) => i.name);
  const base = baseTier({ total, crewed: crewedItems.length > 0 }, { contractRequiredOver: settings.contractRequiredOver, contractRequiredForCrewed: settings.contractRequiredForCrewed });
  const why =
    base.tier === 2
      ? [base.reasons.includes("over-contract-threshold") ? `the total is over ${money(settings.contractRequiredOver)}` : null, base.reasons.includes("crewed") ? `${crewedItems.slice(0, 2).join(" and ")} ${crewedItems.length === 1 ? "needs" : "need"} crew` : null].filter(Boolean).join(" and ")
      : `the total is ${money(settings.contractRequiredOver)} or less${settings.contractRequiredForCrewed ? " and nothing on it needs crew" : ""}`;
  const retainer = total === null ? null : base.tier === 1 ? tier1Amount(total, settings.depositPercentage, settings.tier1Collect === "full" ? "full" : "retainer") : tier1Amount(total, settings.depositPercentage, "retainer");
  res.json({
    total,
    review: { required: review.reasons.length > 0, sentence: review.sentence },
    path: base.tier === 2 ? "contract" : "policy",
    why: `${base.tier === 2 ? "The customer signs the contract" : "The customer gets the short rental policy"} because ${why}.`,
    retainerPercent: settings.depositPercentage,
    retainer,
    collectsFull: base.tier === 1 && settings.tier1Collect === "full",
    payLinksOpenStorefront: settings.payLinksOpenStorefront,
    deliveryArea: area ? { ...publicArea(area), warning: staffAreaWarning(area) } : null,
  });
});

// Block LAUNCH1: what New booking tells staff about the distance. Staff are
// never stopped; outside the area is theirs to decide.
export function staffAreaWarning(area: AreaCheck): string | null {
  if (area.status === "outside") return `Outside the delivery area: ${milesText(area.miles as number)} from ${area.centerZip}, over the ${area.radiusMiles} mile radius. You can still book it.`;
  if (area.status === "unknown") return `The distance from ${area.centerZip} could not be measured for this address. Check it by hand.`;
  return null;
}

// Block F3b. The address lookup for New booking: what Google finds for the
// typed address. It only tells staff; a staff booking is never refused over
// its address, and the booking is checked again after it is made.
staffBookingRouter.post("/address-check", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const text = typeof body.address === "string" ? safeInline(body.address, MAX_ADDRESS_LENGTH) : "";
  if (!text) return res.status(400).json({ error: "Type the address first." });
  const account = await getDefaultAccount();
  const o = await lookupAddress(account.id, { text });
  if (o.kind === "exact") {
    const area = await checkDeliveryArea(account.id, o.place);
    return res.json({ exact: true, formattedAddress: o.place.formattedAddress, reason: null, deliveryArea: { ...publicArea(area), warning: staffAreaWarning(area) } });
  }
  res.json({ exact: o.kind === "not-exact" ? false : null, formattedAddress: null, reason: o.reason });
});

staffBookingRouter.post("/", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;

  const account = await getDefaultAccount();
  let customer: { id: string; name: string | null; phone: string; email: string } | null = null;
  if (body.customerId !== undefined && body.customerId !== null && body.customerId !== "") {
    customer =
      typeof body.customerId === "string"
        ? await prisma.customer.findFirst({ where: { id: body.customerId, accountId: account.id }, select: { id: true, name: true, phone: true, email: true } })
        : null;
    if (!customer) return res.status(400).json({ error: "customerId must be a customer on this account" });
  }
  const name = normalizeText(body.customerName) ?? customer?.name ?? null;
  if (!name) return res.status(400).json({ error: "customerName is required" });
  const contact = resolveContact(body, customer ? { phone: customer.phone, email: customer.email } : null);
  if (typeof contact === "string") return res.status(400).json({ error: contact });

  const itemIds = resolveItemIds(body, (await getSettings(account.id)).maxItemsPerBooking);
  if (typeof itemIds === "string") return res.status(400).json({ error: itemIds });
  const quantities = parseQuantities(body.quantities, itemIds);
  if (typeof quantities === "string") return res.status(400).json({ error: quantities });
  const date = normalizeDate(body.eventDate);
  if (date === null || date === INVALID) return res.status(400).json({ error: "eventDate is required and must be a valid YYYY-MM-DD date" });
  const dateText = date.toISOString().slice(0, 10);
  if (dateText < todayEastern()) return res.status(400).json({ error: "eventDate can't be in the past" });
  // Block A8: staff give the guest count for a per-guest package too.
  const staffGuestCount = parseGuestCount(body.guestCount);
  if (typeof staffGuestCount === "string") return res.status(400).json({ error: staffGuestCount });
  const address = optionalText(body.address, MAX_ADDRESS_LENGTH);
  if (address === INVALID) return res.status(400).json({ error: `address must be text up to ${MAX_ADDRESS_LENGTH} characters` });
  const eventTime = optionalText(body.eventTime, MAX_TIME_LENGTH);
  if (eventTime === INVALID) return res.status(400).json({ error: `eventTime must be text up to ${MAX_TIME_LENGTH} characters` });
  const selections = parseAddonSelections(body.addons, itemIds);
  if (typeof selections === "string") return res.status(400).json({ error: selections, reason: "addon-invalid" });
  const packageId = resolvePackageId(body);
  if (packageId === INVALID) return res.status(400).json({ error: "packageId must be a package id" });

  const occasion = resolveOccasion(body);
  if (occasion === INVALID) return res.status(400).json({ error: "occasion must be a known occasion, like Wedding or Sweet 16" });
  const balancePaymentPreference = resolveBalancePreference(body);
  if (balancePaymentPreference === INVALID) return res.status(400).json({ error: `balancePaymentPreference must be one of ${BALANCE_PREFERENCES.join(", ")}` });
  // Block F3b: the staff tick is no longer required. It is a record that the
  // customer agreed by phone; the customer accepts the policy themselves on
  // the pay page, and that is what the booking shows.
  if (body.agreed !== undefined && typeof body.agreed !== "boolean") return res.status(400).json({ error: "agreed must be true or false" });
  const setupNotes = optionalText(body.setupNotes, 500);
  if (setupNotes === INVALID) return res.status(400).json({ error: "setupNotes must be text up to 500 characters" });
  let designRequestId: string | null = null;
  const carried: { place?: ExactPlace; pin?: { setupLat: number | null; setupLng: number | null; setupNotes: string | null }; eventAddressSameAsHome?: boolean; guestCount?: number | null } = {};
  if (body.designRequestId !== undefined && body.designRequestId !== null && body.designRequestId !== "") {
    if (typeof body.designRequestId !== "string") return res.status(400).json({ error: "designRequestId must be a design request id" });
    const request = await prisma.designRequest.findFirst({
      where: { id: body.designRequestId, accountId: account.id },
      select: { status: true, address: true, placeId: true, deliveryComponents: true, addressLat: true, addressLng: true, setupLat: true, setupLng: true, setupNotes: true, eventAddressSameAsHome: true, guestCount: true },
    });
    if (!request) return res.status(404).json({ error: "design request not found" });
    if (request.status !== "Open") return res.status(409).json({ error: "That design request was already turned into a booking or dismissed.", reason: "request-unavailable" });
    designRequestId = body.designRequestId;
    // Block F2: what the customer gave with the request goes onto the
    // booking. The exact place and the pin only fit while the address is the
    // one they gave; the setup notes, the tick and the guest count always do.
    const sameAddress = address !== null && request.address !== null && address.trim() === request.address.trim();
    if (sameAddress && request.placeId && request.addressLat !== null && request.addressLng !== null) {
      carried.place = { placeId: request.placeId, formattedAddress: request.address as string, lat: request.addressLat, lng: request.addressLng, components: (request.deliveryComponents ?? { streetNumber: "", route: "", city: "", state: "", zip: "" }) as ExactPlace["components"] };
    }
    carried.pin = { setupLat: sameAddress ? request.setupLat : null, setupLng: sameAddress ? request.setupLng : null, setupNotes: request.setupNotes };
    carried.eventAddressSameAsHome = request.eventAddressSameAsHome;
    carried.guestCount = request.guestCount;
  }

  let totalOverride: number | null | undefined;
  if (body.total !== undefined) {
    if (body.total === null) totalOverride = null;
    else if (typeof body.total === "number" && Number.isFinite(body.total) && body.total >= 0) totalOverride = Math.round(body.total * 100) / 100;
    else return res.status(400).json({ error: "total must be a number of 0 or more, or null" });
  }

  const result = await createDirectBooking({
    staff: true,
    occasion,
    balancePaymentPreference,
    agreed: body.agreed === true,
    designRequestId,
    name,
    contact,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    itemIds,
    quantities,
    date,
    dateText,
    eventTime,
    address,
    selections,
    packageId,
    totalOverride,
    guestCount: staffGuestCount ?? carried.guestCount ?? null,
    place: carried.place ?? null,
    pin: setupNotes ? { setupLat: carried.pin?.setupLat ?? null, setupLng: carried.pin?.setupLng ?? null, setupNotes: safeInline(setupNotes, 500) } : (carried.pin ?? null),
    eventAddressSameAsHome: carried.eventAddressSameAsHome === true,
    // Block F1: on unless staff unticked "Send it now".
    sendPayLink: body.sendPayLink !== false,
    // Block F3a: the lead this booking was built from, if any.
    leadId: typeof body.leadId === "string" && body.leadId !== "" ? body.leadId : null,
  });
  res.status(result.status).json(result.body);
});
