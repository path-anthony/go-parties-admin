import { Router } from "express";
import { getDefaultAccount } from "../account.js";
import { parseAddonSelections } from "../addons.js";
import { AddonSelectionError } from "../addons.js";
import { currentPolicy, fillPolicyText, publicPolicy } from "../policy.js";
import { CartError, issueQuote, normalizeCart, resolveCart, tierFor } from "../quotes.js";
import { getSettings } from "../settings.js";
import { tier1Amount } from "../tiers.js";
import { canonicalOccasion } from "../../src/lib/occasions.js";
import { INVALID, normalizeDate, normalizeText, todayEastern } from "../validate.js";
import { safeInline } from "../sanitize.js";
import { parseGuestCount } from "../packagePricing.js";
import { NOT_EXACT_MESSAGE, lookupAddress } from "../addressLookup.js";
import { parseQuantities, tooManyItems } from "./directBookings.js";
import { checkDeliveryArea, publicArea } from "../deliveryArea.js";

// Block T1. POST /api/bookings/tier: which agreement a cart needs. Public
// (the storefront asks once the cart and date are fixed, and again right
// before the hold), rate limited where it is mounted. A tier 2 answer
// carries the quote: the GO contract composed from the cart, and the hash
// the signature must match. The thresholds themselves are never sent.

const router = Router();

router.post("/", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  let itemIds: string[];
  if (body.itemIds !== undefined && body.itemId !== undefined) return res.status(400).json({ error: "send itemId or itemIds, not both" });
  if (body.itemIds !== undefined) {
    if (!Array.isArray(body.itemIds) || body.itemIds.length === 0 || !body.itemIds.every((id): id is string => typeof id === "string" && id !== "")) return res.status(400).json({ error: "itemIds must be a non-empty array of item ids" });
    itemIds = [...new Set(body.itemIds as string[])];
    // Block FIX1: the same cap the hold uses, from Booking rules.
    const max = (await getSettings((await getDefaultAccount()).id)).maxItemsPerBooking;
    if (itemIds.length > max) return res.status(400).json({ error: tooManyItems(max), reason: "too-many-items", max });
  } else if (typeof body.itemId === "string" && body.itemId !== "") itemIds = [body.itemId];
  else return res.status(400).json({ error: "itemId or itemIds is required" });
  const date = normalizeDate(body.eventDate);
  if (date === null || date === INVALID) return res.status(400).json({ error: "eventDate is required and must be a valid YYYY-MM-DD date" });
  const dateText = date.toISOString().slice(0, 10);
  if (dateText < todayEastern()) return res.status(400).json({ error: "eventDate can't be in the past" });
  const eventTime = body.eventTime === undefined || body.eventTime === null ? null : typeof body.eventTime === "string" ? safeInline(body.eventTime, 60) || null : INVALID;
  if (eventTime === INVALID) return res.status(400).json({ error: "eventTime must be text" });
  let occasion: string | null = null;
  if (body.occasion !== undefined && body.occasion !== null && body.occasion !== "") {
    occasion = typeof body.occasion === "string" ? canonicalOccasion(body.occasion) : null;
    if (!occasion) return res.status(400).json({ error: "occasion must be a known occasion, like Wedding or Sweet 16" });
  }
  const packageId = body.packageId === undefined || body.packageId === null ? null : typeof body.packageId === "string" && body.packageId !== "" ? body.packageId : INVALID;
  if (packageId === INVALID) return res.status(400).json({ error: "packageId must be a package id" });
  const selections = parseAddonSelections(body.addons, itemIds);
  if (typeof selections === "string") return res.status(400).json({ error: selections, reason: "addon-invalid" });
  const addons = selections.size > 0 ? Object.fromEntries(selections.entries()) : null;
  // Block A8: the guest count for a per-guest package (optional otherwise).
  const guestCount = parseGuestCount(body.guestCount);
  if (typeof guestCount === "string") return res.status(400).json({ error: guestCount, reason: "guest-count-invalid" });
  // Block FIX1: units per item, the same shape the hold takes.
  const quantities = parseQuantities(body.quantities, itemIds);
  if (typeof quantities === "string") return res.status(400).json({ error: quantities, reason: "quantity-invalid", field: "quantities" });
  const cart = normalizeCart({ itemIds, packageId, addons, eventDate: dateText, eventTime, occasion: normalizeText(occasion), guestCount, quantities });
  // Block A9: the event address, when the storefront sends it with the
  // quote: a place id from its suggestions, or typed text. A clear "not
  // exact" answer is refused here so the customer hears early; the hold
  // asks again (the cache answers) and refuses the same way.
  if (body.placeId !== undefined && body.placeId !== null && (typeof body.placeId !== "string" || !/^[A-Za-z0-9_-]{1,300}$/.test(body.placeId))) return res.status(400).json({ error: "placeId must be a Google place id" });
  if (body.address !== undefined && body.address !== null && (typeof body.address !== "string" || body.address.length > 300)) return res.status(400).json({ error: "address must be text up to 300 characters" });
  const addressQuery = typeof body.placeId === "string" && body.placeId ? { placeId: body.placeId } : typeof body.address === "string" && safeInline(body.address, 300) ? { text: safeInline(body.address, 300) } : null;

  const account = await getDefaultAccount();
  let address: { formattedAddress: string; placeId: string; lat: number; lng: number } | null = null;
  if (addressQuery) {
    const o = await lookupAddress(account.id, addressQuery);
    if (o.kind === "not-exact") return res.status(400).json({ error: NOT_EXACT_MESSAGE, reason: "address-not-exact", field: "address" });
    if (o.kind === "exact") address = { formattedAddress: o.place.formattedAddress, placeId: o.place.placeId, lat: o.place.lat, lng: o.place.lng };
  }
  let resolved;
  try {
    resolved = await resolveCart(account.id, cart);
  } catch (err) {
    if (err instanceof CartError) return res.status(err.status).json({ error: err.message, reason: err.reason });
    if (err instanceof AddonSelectionError) return res.status(400).json({ error: err.message, reason: err.reason });
    throw err;
  }
  // Block LAUNCH1: the delivery area, measured to the event address when one
  // was sent. Outside it the order is a request for staff (tier 3, reason
  // "outside-area"): no payment. Null when no address was sent yet.
  const area = addressQuery ? await checkDeliveryArea(account.id, address) : null;
  const deliveryArea = area ? publicArea(area) : null;
  const { tier, reasons } = await tierFor(account.id, resolved, cart.occasion, area?.outside ? area.miles : null);
  const settings = await getSettings(account.id);
  const total = resolved.total;
  // Block FIX1: how each line was priced (per guest, or by quantity), and the
  // guest count used, so the store shows the same figures it is charged.
  const priced = { lines: resolved.priced.lines.map((l) => ({ itemId: l.itemId, name: l.name, perGuest: l.perGuest, quantity: l.quantity, guests: l.guests, unitPrice: l.unitPrice, lineTotal: l.lineTotal })), guestCount: cart.guestCount ?? null };
  if (tier === 3) {
    return res.json({ tier, reasons, total, ...priced, retainerPercent: settings.depositPercentage, retainerAmount: total === null ? null : Math.round(total * settings.depositPercentage) / 100, policy: null, contract: null, quoteExpiresAt: null, address, deliveryArea, responseDays: settings.requestResponseDays });
  }
  if (tier === 2) {
    const q = await issueQuote(account.id, cart, resolved);
    return res.json({
      tier,
      reasons,
      total: q.totalCents / 100,
      ...priced,
      retainerPercent: settings.depositPercentage,
      retainerAmount: q.retainerCents / 100,
      policy: null,
      contract: { quoteId: q.quoteId, contentHash: q.contentHash, termsVersion: q.termsVersion, format: "go-v2", document: q.document },
      quoteExpiresAt: q.quoteExpiresAt,
      address,
      deliveryArea,
    });
  }
  const policy = publicPolicy(await currentPolicy(account.id));
  const collect = settings.tier1Collect === "full" ? "full" : "retainer";
  res.json({
    tier,
    reasons,
    total,
    ...priced,
    retainerPercent: collect === "full" ? 100 : settings.depositPercentage,
    retainerAmount: total === null ? null : tier1Amount(total, settings.depositPercentage, collect),
    // Block FIX1: the numbers are filled in from Settings now, so the text
    // always says what checkout charges.
    policy: policy ? { version: policy.version, text: fillPolicyText(policy.text, settings) } : null,
    contract: null,
    quoteExpiresAt: null,
    address,
    deliveryArea,
  });
});

export default router;
