import { isPerGuest } from "./packagePricing.js";
import { PricingError, countsAgainstStock, priceCart, type Priced } from "./pricing.js";
import { prisma } from "./db.js";
import { getDefaultAccount } from "./account.js";
import { resolveAddons, type ChosenAddon } from "./addons.js";
import { loadGoSigner } from "./contracts.js";
import { composeGoDocument, goDocumentHash, rollUpServices, type BookedLine, type GoDocument, type GoSignature } from "./contract/goDocument.js";
import { contractLogo, numbersFrom } from "./contract/goLoad.js";
import { currentTerms, serviceRows, termsVersionById } from "./contract/goTerms.js";
import { apiBase } from "./contract/links.js";
import { needsCrew } from "./gigs.js";
import { getSettings, reviewRulesOf } from "./settings.js";
import { addDays, atEastern, easternDay } from "./automation/time.js";
import { decideTier, type Tier, type TierReason } from "./tiers.js";

// Block T1. A tier 2 quote: the GO contract composed from a cart before a
// booking exists, so the customer reads and signs it in checkout. The
// document is built the same way the sent contract is (goDocument.ts), with
// the client fields empty, GO's signature in place and the confirm-by date
// pinned to the day the quote was made. The hash the customer signs is the
// hash of exactly that document; the hold rebuilds it and refuses anything
// that no longer matches.

// Block A8: what a storefront caller hears about a hidden item.
export const HIDDEN_MESSAGE = "This item isn't available to book online. Call or text GO about it.";

export type QuoteCart = {
  itemIds: string[];
  packageId: string | null;
  addons: Record<string, string[]> | null;
  eventDate: string; // YYYY-MM-DD
  eventTime: string | null;
  occasion: string | null;
  // Block A8: the guest count a per-guest package is priced on; null
  // otherwise. Part of the cart, so part of the quote hash.
  guestCount?: number | null;
  // Block FIX1: units per item when more than one. Part of the cart, so part
  // of the quote hash. Ones are left out so a cart without quantities hashes
  // the same as before.
  quantities?: Record<string, number> | null;
};

// The cart in a stable spelling: items and add-on ids sorted, so the same
// cart written in a different order makes the same quote.
export function normalizeCart(cart: QuoteCart): QuoteCart {
  const itemIds = [...new Set(cart.itemIds)].sort();
  const addons = cart.addons
    ? Object.fromEntries(
        Object.entries(cart.addons)
          .filter(([itemId, ids]) => itemIds.includes(itemId) && Array.isArray(ids) && ids.length > 0)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([itemId, ids]) => [itemId, [...new Set(ids)].sort()]),
      )
    : null;
  const quantities = cart.quantities
    ? Object.fromEntries(
        Object.entries(cart.quantities)
          .filter(([itemId, n]) => itemIds.includes(itemId) && Number.isInteger(n) && n > 1)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      )
    : null;
  return {
    itemIds,
    packageId: cart.packageId || null,
    addons: addons && Object.keys(addons).length > 0 ? addons : null,
    eventDate: cart.eventDate,
    eventTime: cart.eventTime?.trim() || null,
    occasion: cart.occasion?.trim() || null,
    guestCount: cart.guestCount ?? null,
    ...(quantities && Object.keys(quantities).length > 0 ? { quantities } : {}),
  };
}

// A quote lives until the end of the day it was made, Eastern.
export function quoteExpiry(now: Date): Date {
  return new Date(atEastern(addDays(easternDay(now), 1), 0, 0).getTime() - 1000);
}

export class CartError extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string, message: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

export type ResolvedCart = {
  items: { id: string; name: string; category: string; price: number | null; priceUnit: string | null; skills: string[]; unitCount: number; countsAgainstStock: boolean; maxPerDay: number | null }[];
  // price is what the package costs for this cart (the bundle, or the
  // per-guest total for the count given).
  pkg: { id: string; name: string; price: number; occasions: string[]; pricingMode: string; guestCount: number | null } | null;
  wanted: { item: ResolvedCart["items"][number]; quantity: number }[];
  addonRows: (ChosenAddon & { quantity: number })[];
  // Dollars, add-ons included. Null when nothing has a price.
  total: number | null;
  crewed: boolean;
  categories: string[];
  occasions: string[];
  // Block FIX1: the one pricing rule's answer, line by line.
  priced: Priced;
};

// Prices the cart the way a direct booking does: the package's bundle price
// or each priced item times its quantity, plus the chosen add-ons.
export async function resolveCart(accountId: string, cart: QuoteCart, opts: { enforceRequired?: boolean } = {}): Promise<ResolvedCart> {
  const [pkg, found] = await Promise.all([
    cart.packageId
      ? prisma.package.findFirst({ where: { id: cart.packageId, accountId, status: "Published" }, include: { items: { select: { itemId: true, quantity: true } } } })
      : Promise.resolve(null),
    prisma.item.findMany({ where: { id: { in: cart.itemIds }, accountId }, include: { _count: { select: { units: true } } } }),
  ]);
  if (cart.packageId && !pkg) throw new CartError(404, "not-found", "package not found or not published");
  // Block A8: a hidden item cannot be priced or booked from the storefront.
  const hiddenOne = found.find((i) => i.hidden);
  if (hiddenOne) throw new CartError(400, "hidden", HIDDEN_MESSAGE);
  if (pkg) {
    const packageIds = new Set(pkg.items.map((row) => row.itemId));
    const same = packageIds.size === cart.itemIds.length && cart.itemIds.every((id) => packageIds.has(id));
    if (!same) throw new CartError(400, "package-mismatch", "The items don't match the package. Book the package as it is, or book the items on their own.");
  }
  const items = cart.itemIds.map((id) => found.find((i) => i.id === id)).filter((i) => i !== undefined);
  if (items.length !== cart.itemIds.length) throw new CartError(404, "not-found", cart.itemIds.length === 1 ? "item not found" : "One or more items were not found");
  const mapped = items.map((i) => ({ id: i.id, name: i.name, category: i.category, price: i.price === null ? null : Number(i.price), priceUnit: i.priceUnit, skills: i.skills, unitCount: i._count.units, countsAgainstStock: countsAgainstStock(i), maxPerDay: i.maxPerDay }));
  const selections = new Map<string, string[]>(Object.entries(cart.addons ?? {}));
  const chosen = await resolveAddons(items, selections, { enforceRequired: opts.enforceRequired ?? false });
  // Block FIX1: the one pricing rule (server/pricing.ts) prices the cart.
  const quantities = pkg ? Object.fromEntries(pkg.items.map((row) => [row.itemId, row.quantity])) : (cart.quantities ?? {});
  let priced: Priced;
  try {
    priced = priceCart({ items: mapped, quantities, guestCount: cart.guestCount ?? null, addons: chosen, pkg });
  } catch (err) {
    if (err instanceof PricingError) throw new CartError(400, err.reason, err.message);
    throw err;
  }
  const wanted = mapped.map((item) => ({ item, quantity: priced.lines.find((l) => l.itemId === item.id)?.quantity ?? 1 }));
  const multiplierOf = (itemId: string) => priced.lines.find((l) => l.itemId === itemId)?.multiplier ?? 1;
  const addonRows = chosen.map((a) => ({ ...a, quantity: multiplierOf(a.itemId) }));
  const total = priced.total;
  const pkgPrice = pkg && total !== null ? Math.round((total - priced.addonsTotal) * 100) / 100 : 0;
  return {
    items: mapped,
    pkg: pkg ? { id: pkg.id, name: pkg.name, price: pkgPrice, occasions: pkg.occasions, pricingMode: pkg.pricingMode, guestCount: isPerGuest(pkg) ? (cart.guestCount ?? null) : null } : null,
    wanted,
    addonRows,
    total,
    priced,
    crewed: mapped.some((i) => needsCrew(i)),
    categories: mapped.map((i) => i.category),
    occasions: [...(cart.occasion ? [cart.occasion] : []), ...(pkg?.occasions ?? [])],
  };
}

export async function tierFor(accountId: string, resolved: ResolvedCart, occasion: string | null = null, outsideMiles: number | null = null): Promise<{ tier: Tier; reasons: TierReason[]; reviewReason: string | null }> {
  const s = await getSettings(accountId);
  return decideTier(
    { total: resolved.total, occasion, packageOccasions: resolved.pkg?.occasions ?? [], crewed: resolved.crewed, outsideMiles },
    { review: reviewRulesOf(s), contractRequiredOver: s.contractRequiredOver, contractRequiredForCrewed: s.contractRequiredForCrewed },
  );
}

// The cart as contract lines: one per item, in item id order, the price
// per unit carrying that item's add-on deltas so the contract total matches
// what was quoted.
export function cartLines(resolved: ResolvedCart): BookedLine[] {
  return [...resolved.wanted]
    .sort((a, b) => (a.item.id < b.item.id ? -1 : 1))
    .map(({ item, quantity }) => {
      const deltas = resolved.addonRows.filter((a) => a.itemId === item.id).reduce((sum, a) => sum + a.priceDelta, 0);
      // A package is one price for the whole cart: its items print without
      // a fee each and the bundle price goes on the first line.
      const unitPriceCents = resolved.pkg ? null : item.price === null ? null : Math.round((item.price + deltas) * 100);
      // Block FIX1: a per-guest line is priced on the guest count.
      const line = resolved.priced.lines.find((l) => l.itemId === item.id);
      return { itemId: item.id, name: item.name, category: item.category, quantity, unitPriceCents, needsCrew: needsCrew(item), guests: line?.perGuest ? line.guests : null };
    });
}

export type QuoteDocumentInput = {
  accountId: string;
  resolved: ResolvedCart;
  cart: QuoteCart;
  // The instant GO's signature carries and the confirm-by window counts from.
  goSignedAt: Date;
  termsVersionId: string | null;
  client?: { nameOrg: string; email: string | null; phoneCell: string | null; mailingAddress: string | null; city: string | null; state: string | null; zip: string | null } | null;
  signatures?: { client: GoSignature | null; additional: GoSignature | null };
};

// Composes the quote document. With no client, the fields print empty (what
// the customer reads and signs); with one, the same document filled in (what
// is stored as signed).
export async function composeQuoteDocument(input: QuoteDocumentInput): Promise<{ document: GoDocument; contentHash: string; termsVersionId: string }> {
  const [settings, terms, rows, logo, signer] = await Promise.all([
    getSettings(input.accountId),
    input.termsVersionId ? termsVersionById(input.termsVersionId).then((t) => t ?? currentTerms(input.accountId)) : currentTerms(input.accountId),
    serviceRows(input.accountId),
    contractLogo(input.accountId),
    loadGoSigner(input.accountId),
  ]);
  const lines = cartLines(input.resolved);
  const overrides: Record<string, { feeCents?: number | null }> = {};
  const rolled = rollUpServices(rows, lines, overrides);
  // A package's bundle price goes on the first row that has an item.
  if (input.resolved.pkg) {
    const first = rolled.find((r) => !r.isGroupHeading && r.items.length > 0);
    if (first) first.feeCents = Math.round(input.resolved.pkg.price * 100) + Math.round(input.resolved.addonRows.reduce((s, a) => s + a.priceDelta * a.quantity, 0) * 100);
  }
  const document = composeGoDocument({
    terms: terms.content,
    numbers: numbersFrom(settings),
    company: {
      name: settings.contractCompanyName,
      addressLine: settings.contractAddressLine,
      phone: settings.contractPhone,
      email: settings.contractEmail,
      website: settings.contractWebsite,
      footerLine: settings.contractFooterLine,
      logoUrl: `${apiBase()}/api/contracts/logo.png?v=${logo.etag}`,
    },
    sentAt: input.goSignedAt,
    signAndPayWindowDays: settings.signAndPayWindowDays,
    client: {
      nameOrg: input.client?.nameOrg ?? "",
      email: input.client?.email ?? null,
      mailingAddress: input.client?.mailingAddress ?? null,
      city: input.client?.city ?? null,
      state: input.client?.state ?? null,
      zip: input.client?.zip ?? null,
      phoneHome: null,
      phoneWork: null,
      phoneCell: input.client?.phoneCell ?? null,
    },
    event: {
      type: input.cart.occasion,
      guestOfHonor: null,
      date: input.cart.eventDate,
      timeFrom: input.cart.eventTime,
      timeTo: null,
      // Block A8: the count a per-guest package was priced on, so the quote
      // hash changes with it.
      // Block FIX1: and the count per-guest items were priced on.
      expectedGuests: input.resolved.pkg?.guestCount ?? (input.resolved.priced.hasPerGuest ? (input.cart.guestCount ?? null) : null),
      ageRange: null,
      venueName: null,
      venueAddress: null,
      venuePhone: null,
      onsiteContactName: null,
      onsiteContactPhone: null,
      planner: null,
    },
    specialRequests: null,
    rows: rolled,
    discount: { percent: null, amountCents: null, description: null },
    signatures: {
      client: input.signatures?.client ?? null,
      additional: input.signatures?.additional ?? null,
      go: signer ? { printedName: signer.name, signedAt: input.goSignedAt.toISOString() } : null,
    },
  });
  return { document, contentHash: goDocumentHash(document), termsVersionId: terms.id };
}

export type IssuedQuote = {
  quoteId: string;
  contentHash: string;
  termsVersion: number | null;
  document: GoDocument;
  quoteExpiresAt: string;
  totalCents: number;
  retainerCents: number;
  confirmByDate: string;
};

// Makes and stores a quote for a tier 2 cart.
export async function issueQuote(accountId: string, cart: QuoteCart, resolved: ResolvedCart, now = new Date()): Promise<IssuedQuote> {
  // GO's signature and the confirm-by window are pinned to the quote's day
  // (midnight Eastern), so the same cart quoted twice in a day hashes the same.
  const goSignedAt = atEastern(easternDay(now), 0, 0);
  const composed = await composeQuoteDocument({ accountId, resolved, cart, goSignedAt, termsVersionId: null });
  const d = composed.document;
  const terms = await termsVersionById(composed.termsVersionId);
  const totalCents = typeof d.payment.total === "number" ? d.payment.total : 0;
  const retainerCents = typeof d.payment.retainerAmount === "number" ? d.payment.retainerAmount : 0;
  const expiresAt = quoteExpiry(now);
  const row = await prisma.quote.create({
    data: {
      accountId,
      contentHash: composed.contentHash,
      cart: cart as object,
      document: d as object,
      termsVersionId: composed.termsVersionId,
      confirmByDate: d.header.confirmByDate ?? "",
      goSignedAt,
      totalCents,
      retainerCents,
      expiresAt,
    },
  });
  return { quoteId: row.id, contentHash: row.contentHash, termsVersion: terms?.version ?? null, document: d, quoteExpiresAt: expiresAt.toISOString(), totalCents, retainerCents, confirmByDate: row.confirmByDate };
}

export type QuoteCheck =
  | { ok: true; quote: { id: string; contentHash: string; termsVersionId: string | null; goSignedAt: Date; confirmByDate: string; totalCents: number; retainerCents: number } }
  | { ok: false; reason: "quote-expired" | "contract-changed"; message: string };

const CHANGED = "Your cart or the contract changed. Please read it again.";

// At the hold: the quote exists, is unused and unexpired, the signature
// names its hash, and the contract composed from this cart today still
// hashes the same (the cart, the terms and the numbers are unchanged).
export async function checkQuote(accountId: string, quoteId: string, signedHash: string, cart: QuoteCart, resolved: ResolvedCart, now = new Date()): Promise<QuoteCheck> {
  const q = await prisma.quote.findFirst({ where: { id: quoteId, accountId } });
  if (!q) return { ok: false, reason: "quote-expired", message: CHANGED };
  if (q.usedByBookingId || q.expiresAt.getTime() < now.getTime()) return { ok: false, reason: "quote-expired", message: CHANGED };
  if (signedHash !== q.contentHash) return { ok: false, reason: "contract-changed", message: CHANGED };
  const again = await composeQuoteDocument({ accountId, resolved, cart, goSignedAt: q.goSignedAt ?? q.createdAt, termsVersionId: q.termsVersionId });
  if (again.contentHash !== q.contentHash) return { ok: false, reason: "contract-changed", message: CHANGED };
  return { ok: true, quote: { id: q.id, contentHash: q.contentHash, termsVersionId: q.termsVersionId, goSignedAt: q.goSignedAt ?? q.createdAt, confirmByDate: q.confirmByDate, totalCents: q.totalCents, retainerCents: q.retainerCents } };
}

export async function defaultAccountId(): Promise<string> {
  return (await getDefaultAccount()).id;
}
