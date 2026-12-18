// Block LAUNCH1. Ask GO fixes and the delivery radius. First the rules with no
// database, then over HTTP on a throwaway database with Google Maps and the
// model replaced: "What about a photo booth?" is no longer blocked (since
// Block LAUNCH2 it is offered, see launch2.test.ts), "what if it rains?"
// changes nothing and the reply says so, a 6 year old's party never gets an
// adults only item, 59 miles books, 61 miles becomes a request with no
// payment. No test calls Google, Anthropic, Stripe or Twilio.
process.env.COOKIE_SECRET = "zz-test-cookie-secret-that-is-long-enough-32";
process.env.TWILIO_ACCOUNT_SID = "ACtest";
process.env.TWILIO_AUTH_TOKEN = "test-token";
process.env.TWILIO_PHONE_NUMBER = "+15005550006";
process.env.STOREFRONT_URL = "https://store.test";
process.env.PUBLIC_API_URL = "https://api.test";
process.env.EMAIL_WEBHOOK_URL = "http://stub.invalid/hook";
process.env.NODE_ENV = "test";
process.env.ALLOWED_ORIGINS = "https://store.test";
process.env.GOOGLE_MAPS_SERVER_KEY = "zz-test-maps-key";
delete process.env.STRIPE_SECRET_KEY;
delete process.env.ANTHROPIC_API_KEY;

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import cookieParser from "cookie-parser";
import express from "express";
import { getDefaultAccount } from "../account.js";
import { runAsActor } from "../actor.js";
import { childAgeOf, isAudience, mayOffer, partyAudience } from "../askAudience.js";
import { isLogisticsQuestion, wantsCartChange } from "../askCart.js";
import { prisma } from "../db.js";
import { setMapsFetch } from "../delivery.js";
import { checkDeliveryArea } from "../deliveryArea.js";
import { areaVerdict, distanceMiles, fillOutsideMessage, outsideReason } from "../deliveryAreaRules.js";
import { customerWriteGuard } from "../security.js";
import customerRouter from "../routes/customer.js";
import directBookingsRouter, { staffBookingRouter } from "../routes/directBookings.js";
import { payApiRouter } from "../routes/pay.js";
import recommendRouter, { MAX_MESSAGES, setAskGoModel } from "../routes/recommend.js";
import tierRouter from "../routes/tier.js";
import { decideTier } from "../tiers.js";

if (!/zz_scratch/.test(process.env.DATABASE_URL ?? "")) throw new Error("launch1.test.ts runs only against a throwaway database (name containing zz_scratch)");

// A point d miles due north of a center (exact on a sphere).
const CENTER = { lat: 41.724, lng: -72.83 };
const north = (miles: number) => ({ lat: CENTER.lat + (miles / 3958.7613) * (180 / Math.PI), lng: CENTER.lng });

// ---- the rules, with no database ---------------------------------------------------

describe("the delivery area rules", () => {
  test("straight-line miles, and 60 or less is inside", () => {
    assert.ok(Math.abs(distanceMiles(CENTER, north(59)) - 59) < 0.001);
    assert.deepEqual(areaVerdict(CENTER, 60, north(59)), { status: "inside", miles: 59, radiusMiles: 60 });
    assert.equal(areaVerdict(CENTER, 60, north(60)).status, "inside", "exactly 60 counts as inside");
    assert.equal(areaVerdict(CENTER, 60, north(60.04)).status, "inside", "60.04 reads as 60.0");
    assert.deepEqual(areaVerdict(CENTER, 60, north(61)), { status: "outside", miles: 61, radiusMiles: 60 });
    assert.equal(areaVerdict(CENTER, 60, north(60.1)).status, "outside");
    assert.deepEqual(areaVerdict(null, 60, north(10)), { status: "unknown", miles: null, radiusMiles: 60 }, "no center: cannot be measured");
    assert.deepEqual(areaVerdict(CENTER, 60, null), { status: "unknown", miles: null, radiusMiles: 60 }, "no point: cannot be measured");
  });
  test("the reason staff read, and the owner's message with the phone", () => {
    assert.equal(outsideReason(61), "Outside delivery area (61 miles)");
    assert.equal(outsideReason(74.3), "Outside delivery area (74.3 miles)");
    assert.equal(fillOutsideMessage("Reach us at {{phone}}?", "(413) 391-4635"), "Reach us at (413) 391-4635?");
    assert.equal(fillOutsideMessage("Reach us at {{ phone }}.", ""), "Reach us at our office.");
  });
  test("outside the area is tier 3 whatever the total, with the reason first", () => {
    const rules = { review: { kids: 10000, adult: 10000, wedding: 5000, corporate: 5000, other: 10000 }, contractRequiredOver: 1000, contractRequiredForCrewed: true };
    assert.deepEqual(decideTier({ total: 100, crewed: false, outsideMiles: 61 }, rules), { tier: 3, reasons: ["outside-area"], reviewReason: "Outside delivery area (61 miles)" });
    assert.deepEqual(decideTier({ total: 100, crewed: false, outsideMiles: null }, rules), { tier: 1, reasons: [], reviewReason: null });
    assert.equal(decideTier({ total: 12000, crewed: false, outsideMiles: 70 }, rules).reviewReason, "Outside delivery area (70 miles). Total is $10,000 or more");
  });
});

describe("Ask GO rules", () => {
  test("an add asked as a question is a change; a logistics question is not", () => {
    for (const t of ["What about a photo booth?", "Could you put in some games?", "Can you find a slide too?", "What else do you have for the kids?", "Anything for the adults?", "Do you have a cotton candy machine?", "more ideas?", "Do you have water slides?", "Can you add a tent in case it rains?"]) assert.equal(wantsCartChange(t), true, t);
    for (const t of ["what if it rains?", "Do you deliver to Avon?", "How much space do we need?", "Do we need power for the bounce house?", "Is delivery extra", "How much is the photo booth?", "What is your cancellation policy?"]) assert.equal(isLogisticsQuestion(t), true, t);
  });
  test("a child's age, and what each party may be offered", () => {
    assert.deepEqual(["Birthday for my 6 year old", "she's turning 7", "his 5th birthday", "kids ages 5 to 8", "sweet 16", "my 40th birthday", "20 kids"].map(childAgeOf), [6, 7, 5, 5, 16, null, null]);
    const six = partyAudience("Birthday for my 6 year old, 20 kids");
    assert.deepEqual([six.kidsParty, six.childAge, six.allowed], [true, 6, ["all_ages", "kids"]]);
    assert.equal(mayOffer(six, "adults_only"), false);
    assert.equal(mayOffer(six, "teens_adults"), false);
    const kids = partyAudience("a party for 30 kids");
    assert.deepEqual(kids.allowed, ["all_ages", "kids", "teens_adults"]);
    assert.deepEqual(partyAudience("sweet 16 for 40").allowed, ["all_ages", "kids", "teens_adults"], "a teen: nothing adults only");
    assert.deepEqual(partyAudience("Bachelor party for 20").allowed, ["all_ages", "kids", "teens_adults", "adults_only"]);
    assert.equal(isAudience("adults_only"), true);
    assert.equal(isAudience("everyone"), false);
  });
});

// ---- over HTTP, on a throwaway database -------------------------------------------
const ZZ = "ZZL1";
let accountId = "";
let base = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let accountBefore: Record<string, unknown> | null = null;
const made = { items: [] as string[], customers: [] as string[], policies: [] as string[], statuses: [] as string[] };
const ids = { photo: "", bounce: "", cigar: "", axe: "", chair: "" };
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith("https://api.twilio.com/")) return Promise.resolve(new Response(JSON.stringify({ sid: "SMzz" }), { status: 201 }));
  if (url.startsWith("http://stub.invalid/")) return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  return realFetch(input, init);
}) as typeof fetch;

// Google: a place id "zz-<miles>" is an exact street address that many miles
// north of the center; "zz-down" fails; a typed address "61 miles away" is
// found by geocoding; the ZIP's center comes from a postal code lookup.
const US = { types: ["country"], longText: "United States", shortText: "US" };
let zipLookups = 0;
setMapsFetch((url) => {
  if (url.includes("/geocode/json") && url.includes("components=postal_code")) {
    zipLookups += 1;
    return Promise.resolve(new Response(JSON.stringify({ status: "OK", results: [{ geometry: { location: CENTER } }] }), { status: 200 }));
  }
  if (url.includes("/geocode/json")) {
    const p = north(61);
    return Promise.resolve(new Response(JSON.stringify({ status: "OK", results: [{ place_id: "zz-geo-61", formatted_address: "61 Far Rd, Faraway, MA 01001, USA", types: ["street_address"], geometry: { location: p, location_type: "ROOFTOP" }, address_components: [{ types: ["street_number"], long_name: "61", short_name: "61" }, { types: ["route"], long_name: "Far Road", short_name: "Far Rd" }, { types: ["country"], long_name: "United States", short_name: "US" }] }] }), { status: 200 }));
  }
  const id = decodeURIComponent(url.split("/v1/places/")[1] ?? "");
  if (id === "zz-down") return Promise.reject(new TypeError("fetch failed"));
  const miles = Number(id.replace(/^zz-/, ""));
  if (!id.startsWith("zz-") || !Number.isFinite(miles)) return Promise.resolve(new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 }));
  const p = north(miles);
  return Promise.resolve(new Response(JSON.stringify({ id, formattedAddress: `${miles} Test Rd, Testville, CT 06001, USA`, types: ["street_address"], location: { latitude: p.lat, longitude: p.lng }, addressComponents: [{ types: ["street_number"], longText: String(miles), shortText: String(miles) }, { types: ["route"], longText: "Test Road", shortText: "Test Rd" }, { types: ["postal_code"], longText: "06001", shortText: "06001" }, US] }), { status: 200 }));
});

let ip = 0;
async function call(path: string, init: RequestInit & { cookie?: string } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "Content-Type": "application/json", Origin: "https://store.test", "X-Forwarded-For": `10.12.${Math.floor(ip / 200)}.${ip % 200}` };
  if (init.cookie) headers.Cookie = init.cookie;
  const r = await realFetch(`${base}${path}`, { ...init, headers });
  const set = r.headers.get("set-cookie");
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown>, cookie: set ? set.split(";")[0] : null };
}
const post = (path: string, body: unknown, cookie?: string) => call(path, { method: "POST", body: JSON.stringify(body), cookie });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  accountId = (await getDefaultAccount()).id;
  const a = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  accountBefore = { deliveryRadiusMiles: a.deliveryRadiusMiles, deliveryCenterZip: a.deliveryCenterZip, deliveryCenterLat: a.deliveryCenterLat, deliveryCenterLng: a.deliveryCenterLng, deliveryCenterForZip: a.deliveryCenterForZip, deliveryOutsideMessage: a.deliveryOutsideMessage, rushContactPhone: a.rushContactPhone, reviewAmountKids: a.reviewAmountKids, reviewAmountAdult: a.reviewAmountAdult, reviewAmountWedding: a.reviewAmountWedding, reviewAmountCorporate: a.reviewAmountCorporate, reviewAmountDefault: a.reviewAmountDefault, contractRequiredOver: a.contractRequiredOver, contractRequiredForCrewed: a.contractRequiredForCrewed, requireAgreementCheckbox: a.requireAgreementCheckbox, requireCustomerAccount: a.requireCustomerAccount, directBookingDailyCap: a.directBookingDailyCap, requireBotCheck: a.requireBotCheck, aiDailyCap: a.aiDailyCap };
  await prisma.account.update({ where: { id: accountId }, data: { deliveryRadiusMiles: 60, deliveryCenterZip: "06032", deliveryCenterLat: null, deliveryCenterLng: null, deliveryCenterForZip: null, rushContactPhone: "4133914635", reviewAmountKids: 100000, reviewAmountAdult: 100000, reviewAmountWedding: 100000, reviewAmountCorporate: 100000, reviewAmountDefault: 100000, contractRequiredOver: 100000, contractRequiredForCrewed: false, requireAgreementCheckbox: false, requireCustomerAccount: false, directBookingDailyCap: 1000, requireBotCheck: false } });
  for (const [i, name] of ["New", "Contacted", "Booked", "Lost"].entries()) {
    if ((await prisma.leadStatus.count({ where: { accountId, name } })) === 0) made.statuses.push((await prisma.leadStatus.create({ data: { accountId, name, position: i } })).id);
  }
  const last = await prisma.policyVersion.findFirst({ where: { accountId }, orderBy: { version: "desc" } });
  made.policies.push((await prisma.policyVersion.create({ data: { accountId, version: (last?.version ?? 0) + 1, text: `${ZZ} policy.` } })).id);
  const mk = async (name: string, category: string, price: number, audience: string) => {
    const item = await prisma.item.create({ data: { accountId, name: `${ZZ} ${name}`, category, price, priceUnit: "each", audience, units: { create: Array.from({ length: 20 }, (_, i) => ({ label: String(i + 1) })) } } });
    made.items.push(item.id);
    return item.id;
  };
  ids.photo = await mk("Photo Booth", "Photo and Video", 400, "all_ages");
  ids.bounce = await mk("Castle Bounce House", "Bounce Houses", 250, "kids");
  ids.cigar = await mk("Cigar Bar", "Bar and Cigar", 900, "adults_only");
  ids.axe = await mk("Axe Throwing", "Inflatables", 500, "teens_adults");
  ids.chair = await mk("Gold Chair", "Venue Essentials", 8, "all_ages");

  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser(process.env.COOKIE_SECRET));
  app.use("/api/customer", customerWriteGuard);
  app.use("/api/bookings/direct", customerWriteGuard);
  app.use(express.json({ limit: "64kb" }));
  app.use("/api/customer", customerRouter);
  app.use("/api/bookings/direct", directBookingsRouter);
  app.use("/api/bookings/staff", (_req, _res, next) => runAsActor({ id: "zz-owner", name: "ZZ Owner", role: "Owner" }, () => next()), staffBookingRouter);
  app.use("/api/bookings/tier", tierRouter);
  app.use("/api/pay", payApiRouter);
  // Staff, so the bot check and the public AI cap are out of the way.
  app.use("/api/recommend", (_req, res, next) => {
    res.locals.isAdmin = true;
    next();
  }, recommendRouter);
  app.use(((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.log("[test] route threw:", err instanceof Error ? err.stack : String(err));
    res.status(500).json({ error: "test: route threw" });
  }) as express.ErrorRequestHandler);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  globalThis.fetch = realFetch;
  setMapsFetch(null);
  setAskGoModel(null);
  const bookingIds = (await prisma.booking.findMany({ where: { accountId, customerName: { startsWith: ZZ } }, select: { id: true } })).map((b) => b.id);
  const counts = {
    notifications: (await prisma.notification.deleteMany({ where: { OR: [{ bookingId: { in: bookingIds } }, { body: { contains: ZZ } }, { title: { contains: ZZ } }] } })).count,
    messages: (await prisma.messageLog.deleteMany({ where: { bookingId: { in: bookingIds } } })).count,
    requests: (await prisma.designRequest.deleteMany({ where: { customerName: { startsWith: ZZ } } })).count,
    bookings: (await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } })).count,
    leads: (await prisma.lead.deleteMany({ where: { accountId, OR: [{ customerName: { startsWith: ZZ } }, { contact: { contains: "zz-l1-" } }] } })).count,
    customers: (await prisma.customer.deleteMany({ where: { id: { in: made.customers } } })).count,
    items: (await prisma.item.deleteMany({ where: { id: { in: made.items } } })).count,
    policies: (await prisma.policyVersion.deleteMany({ where: { id: { in: made.policies } } }).catch(() => ({ count: -1 }))).count,
    statuses: (await prisma.leadStatus.deleteMany({ where: { id: { in: made.statuses } } }).catch(() => ({ count: -1 }))).count,
  };
  if (accountBefore) await prisma.account.update({ where: { id: accountId }, data: accountBefore as object });
  console.log("# cleanup", JSON.stringify(counts), "remaining", JSON.stringify({ bookings: await prisma.booking.count({ where: { customerName: { startsWith: ZZ } } }), items: await prisma.item.count({ where: { name: { startsWith: ZZ } } }) }));
  await prisma.$disconnect();
});

// ---- Ask GO -------------------------------------------------------------------------
type ToolInput = Record<string, unknown>;
let seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
// The model answers each call with the next input in the list (the last one
// repeats).
const model = (...inputs: ToolInput[]) => {
  seen = [];
  setAskGoModel(async (request) => {
    seen.push(request);
    const input = inputs[Math.min(seen.length - 1, inputs.length - 1)];
    return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_zz", name: "respond_to_party_request", input }] } as unknown as Pick<Anthropic.Message, "content" | "stop_reason">;
  });
};
type AskReply = { ready: boolean; message: string; cartAction: string; items?: { id: string; name: string }[]; offer?: { items: { id: string }[] } | null; limit?: string; deliveryArea?: { outside: boolean; miles: number; message: string } };
const ask = async (messages: { role: string; content: string }[], extra: Record<string, unknown> = {}) => {
  const r = await realFetch(`${base}/api/recommend`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages, ...extra }) });
  return { status: r.status, json: (await r.json()) as AskReply };
};
const systemText = (r: Anthropic.MessageCreateParamsNonStreaming) => (r.system as Anthropic.TextBlockParam[]).map((b) => b.text).join("\n");
const lineupTalk = [
  { role: "user", content: "Graduation party for 40, about $2000" },
  { role: "assistant", content: "Here is a lineup that fits." },
];

test('"What about a photo booth?" is not blocked: since Block LAUNCH2 it is offered', async () => {
  model({ ready: true, message: "A photo booth fits the party well. Want me to add it?", cart_action: "none", item_ids: [], offer: [{ id: ids.photo, reason: "Pictures to keep." }], offer_kind: "single", suggest_concierge: false, suggestions: [] });
  const r = await ask([...lineupTalk, { role: "user", content: "What about a photo booth?" }], { cart: [{ itemId: ids.chair, quantity: 10 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.cartAction, "none");
  assert.deepEqual(r.json.offer?.items.map((i) => i.id), [ids.photo]);
  assert.equal(seen.length, 1, "allowed the first time, no retry");
});

test('"what if it rains?" changes nothing; when the model changes it anyway the reply says the cart stayed', async () => {
  // The model behaves once corrected: its second answer is what the customer reads.
  model(
    { ready: true, message: "Added a tent so you're covered if it rains.", cart_action: "add", item_ids: [ids.photo], suggest_concierge: false, suggestions: [] },
    { ready: false, message: "If it rains we set up under cover or reschedule with you, at no charge.", cart_action: "none", item_ids: [], suggest_concierge: false, suggestions: [] },
  );
  let r = await ask([...lineupTalk, { role: "user", content: "what if it rains?" }], { cart: [{ itemId: ids.chair }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.cartAction, r.json.items, r.json.message], ["none", undefined, "If it rains we set up under cover or reschedule with you, at no charge."]);
  assert.equal(seen.length, 2);
  assert.match(systemText(seen[1]), /question about logistics/);
  // The model never stops trying: the reply is the plain line, never "Added".
  model({ ready: true, message: "Added a tent so you're covered if it rains.", cart_action: "add", item_ids: [ids.photo], suggest_concierge: false, suggestions: [] });
  r = await ask([...lineupTalk, { role: "user", content: "what if it rains?" }], { cart: [{ itemId: ids.chair }] });
  assert.equal(r.json.cartAction, "none");
  assert.match(r.json.message, /^I kept your cart as it is\./);
  assert.doesNotMatch(r.json.message, /Added/);
});

test("a 6 year old's party never gets an adults only item", async () => {
  // Since Block LAUNCH2 the lineup is offered, not added; the age rule holds either way.
  model({ ready: true, message: "A lineup for a six year old's birthday with room to play. Want me to add these to your cart?", cart_action: "none", item_ids: [], offer: [ids.cigar, ids.bounce, ids.axe, ids.photo].map((id) => ({ id, reason: "" })), offer_kind: "lineup", suggest_concierge: false, suggestions: [] });
  const r = await ask([{ role: "user", content: "Birthday for my 6 year old, 20 kids, about $1500, in the backyard on grass" }]);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const got = (r.json.offer?.items ?? []).map((i) => i.id);
  assert.ok(!got.includes(ids.cigar), "no adults only item");
  assert.ok(!got.includes(ids.axe), "nothing teens and adults for a young child");
  assert.deepEqual(got.sort(), [ids.bounce, ids.photo].sort());
  const sys = systemText(seen[0]);
  assert.doesNotMatch(sys, /Cigar Bar/, "the model never even sees it");
  assert.match(sys, /Castle Bounce House, category: Bounce Houses, price: \$250 \(each\), for: kids/);
  assert.equal(seen.length, 3, "the model was corrected twice and still offered them; they were dropped");
  // A bachelor party may have it.
  model({ ready: true, message: "A cigar bar for the bachelor party, and a photo booth. Want me to add these?", cart_action: "none", item_ids: [], offer: [{ id: ids.cigar, reason: "" }, { id: ids.photo, reason: "" }], offer_kind: "lineup", suggest_concierge: false, suggestions: [] });
  const adult = await ask([{ role: "user", content: "Bachelor party for 20, $3000" }]);
  assert.deepEqual((adult.json.offer?.items ?? []).map((i) => i.id).sort(), [ids.cigar, ids.photo].sort());
});

test("follow-up questions: at most three, then the lineup; the conversation runs to 30 messages", async () => {
  assert.equal(MAX_MESSAGES, 30);
  model({ ready: false, message: "How old is the birthday child turning?", cart_action: "none", item_ids: [], suggest_concierge: false, suggestions: [] });
  await ask([{ role: "user", content: "A birthday party" }]);
  const sys = systemText(seen[0]);
  assert.match(sys, /AT MOST THREE/);
  assert.match(sys, /yard surface/);
  assert.doesNotMatch(sys, /You have asked your follow-up questions/);
  const three = [
    { role: "user", content: "A birthday party" },
    { role: "assistant", content: "How old is the birthday child?" },
    { role: "user", content: "Turning 7" },
    { role: "assistant", content: "How many kids?" },
    { role: "user", content: "About 15" },
    { role: "assistant", content: "Roughly what budget?" },
    { role: "user", content: "Around $800" },
  ];
  model({ ready: true, message: "Here is a lineup for fifteen kids turning seven. Want me to add these to your cart?", cart_action: "none", item_ids: [], offer: [{ id: ids.bounce, reason: "" }], offer_kind: "lineup", suggest_concierge: false, suggestions: [] });
  const r = await ask(three);
  assert.match(systemText(seen[0]), /You have asked your follow-up questions\. Offer the first lineup now/);
  assert.deepEqual([r.json.cartAction, (r.json.offer?.items ?? []).map((i) => i.id)], ["none", [ids.bounce]]);
  // 29 messages are answered; 31 get the friendly end.
  const long = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: i % 2 === 0 ? `Question number ${i}` : `Answer number ${i}` }));
  model({ ready: false, message: "Happy to keep going with this one.", cart_action: "none", item_ids: [], suggest_concierge: false, suggestions: [] });
  assert.equal((await ask(long(29))).json.limit, undefined);
  assert.equal((await ask(long(31))).json.limit, "conversation");
});

test("Ask GO with an event address far away says so, in the owner's words", async () => {
  model({ ready: false, message: "We can still plan it. How many guests are you expecting?", cart_action: "none", item_ids: [], suggest_concierge: false, suggestions: [] });
  const r = await ask([{ role: "user", content: "A graduation party" }], { placeId: "zz-80" });
  assert.equal(r.json.deliveryArea?.outside, true);
  assert.equal(r.json.deliveryArea?.miles, 80);
  assert.match(systemText(seen[0]), /80 miles away, outside GO's delivery area/);
  assert.match(r.json.deliveryArea?.message ?? "", /\(413\) 391-4635/);
});

// ---- the delivery radius ----------------------------------------------------------
let cookie = "";
// The store's delivery object. Its coordinates are made up on purpose: only
// the place Google returns for the id is measured.
const delivery = (placeId: string) => ({ placeId, formattedAddress: "1 Test Rd, Testville, CT 06001, USA", components: { streetNumber: "1", route: "Test Road", city: "Testville", state: "CT", zip: "06001" }, addressLat: CENTER.lat, addressLng: CENTER.lng, setupLat: CENTER.lat, setupLng: CENTER.lng, setupNotes: "" });
const holdBody = (placeId: string, n: number, over: Record<string, unknown> = {}) => ({ itemIds: [ids.photo], eventDate: day(60 + n), eventTime: "2 PM", agreedToPolicy: true, delivery: delivery(placeId), tier: 1, customerName: `${ZZ} Customer`, ...over });

test("the ZIP's center is looked up once and kept", async () => {
  await prisma.account.update({ where: { id: accountId }, data: { deliveryCenterLat: null, deliveryCenterLng: null, deliveryCenterForZip: null } });
  zipLookups = 0;
  const a = await checkDeliveryArea(accountId, north(10));
  const b = await checkDeliveryArea(accountId, north(20));
  assert.deepEqual([a.status, a.miles, b.miles, zipLookups], ["inside", 10, 20, 1]);
  const acc = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  assert.deepEqual([acc.deliveryCenterForZip, acc.deliveryCenterLat], ["06032", CENTER.lat]);
});

test("59 miles books; 61 miles becomes a request with no payment, the reason and the owner's message", async () => {
  const s = await post("/api/customer/signup", { name: `${ZZ} Customer`, phone: "860-555-0741", email: "zz-l1-1@example.test", password: "a-long-enough-password" });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  made.customers.push((s.json.customer as { id: string }).id);
  cookie = s.cookie as string;

  // The price check says where the event is.
  const near = await post("/api/bookings/tier", { itemIds: [ids.photo], eventDate: day(61), eventTime: "2 PM", placeId: "zz-59" });
  assert.equal(near.status, 200, JSON.stringify(near.json));
  assert.equal(near.json.tier, 1);
  assert.deepEqual(near.json.deliveryArea, { status: "inside", outside: false, miles: 59, radiusMiles: 60, message: null });
  const far = await post("/api/bookings/tier", { itemIds: [ids.photo], eventDate: day(62), eventTime: "2 PM", placeId: "zz-61" });
  assert.equal(far.json.tier, 3);
  assert.deepEqual(far.json.reasons, ["outside-area"]);
  const farArea = far.json.deliveryArea as { outside: boolean; miles: number; message: string };
  assert.deepEqual([farArea.outside, farArea.miles], [true, 61]);
  assert.equal(farArea.message, "It looks like you're outside of our delivery radius, but we have your party and would love to connect you with one of our partners in your area. Can you please reach out to us at (413) 391-4635?");

  // 59 miles: a booking, inside.
  const booked = await post("/api/bookings/direct", holdBody("zz-59", 1), cookie);
  assert.equal(booked.status, 201, JSON.stringify(booked.json));
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: booked.json.bookingId as string } });
  assert.deepEqual([b.deliveryArea, b.deliveryMiles], ["inside", 59]);

  // 61 miles: a request for staff. Nothing held, no booking, no payment,
  // even though the browser's own coordinates say the center.
  const bookingsBefore = await prisma.booking.count({ where: { customerName: { startsWith: ZZ } } });
  const req = await post("/api/bookings/direct", holdBody("zz-61", 2, { tier: 3 }), cookie);
  assert.equal(req.status, 202, JSON.stringify(req.json));
  assert.deepEqual(req.json.reasons, ["outside-area"]);
  assert.equal(req.json.message, farArea.message);
  assert.equal(await prisma.booking.count({ where: { customerName: { startsWith: ZZ } } }), bookingsBefore, "no booking was made");
  const dr = await prisma.designRequest.findUniqueOrThrow({ where: { id: req.json.designRequestId as string } });
  assert.deepEqual([dr.reviewReason, dr.deliveryArea, dr.deliveryMiles], ["Outside delivery area (61 miles)", "outside", 61]);
  assert.equal(req.json.bookingId, undefined, "no booking id, so nothing to pay");

  // My party shows it with the message and the phone.
  const mine = ((await call("/api/customer/requests", { cookie })).json.requests as { id: string; outsideArea: boolean; deliveryMiles: number; outsideAreaMessage: string }[]).find((x) => x.id === dr.id)!;
  assert.deepEqual([mine.outsideArea, mine.deliveryMiles, mine.outsideAreaMessage], [true, 61, farArea.message]);
});

test("an address that cannot be measured books as normal and staff are told", async () => {
  const r = await post("/api/bookings/direct", holdBody("zz-down", 3), cookie);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: r.json.bookingId as string } });
  assert.equal(b.deliveryArea, "unknown");
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(await prisma.notification.count({ where: { bookingId: b.id, type: "delivery-area-unknown" } }), 1);
});

test("the pay link: a store booking outside the area (the radius shrank) is not paid; staff bookings are never stopped", async () => {
  const r = await post("/api/bookings/direct", holdBody("zz-55", 4), cookie);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const token = (await prisma.booking.findUniqueOrThrow({ where: { id: r.json.bookingId as string } })).payToken as string;
  // Inside: the check passes and payment is simply not set up in tests.
  let pay = await post(`/api/pay/${token}/session`, {});
  assert.equal(pay.json.reason, "not-payable", JSON.stringify(pay.json));
  await prisma.account.update({ where: { id: accountId }, data: { deliveryRadiusMiles: 50 } });
  pay = await post(`/api/pay/${token}/session`, {});
  assert.deepEqual([pay.status, pay.json.reason], [409, "outside-area"]);
  assert.match(pay.json.error as string, /outside of our delivery radius/);
  // The same booking made by staff would not be stopped.
  await prisma.booking.update({ where: { id: r.json.bookingId as string }, data: { origin: "staff" } });
  pay = await post(`/api/pay/${token}/session`, {});
  assert.equal(pay.json.reason, "not-payable");
  await prisma.account.update({ where: { id: accountId }, data: { deliveryRadiusMiles: 60 } });
});

test("staff New booking only warns", async () => {
  const p = await post("/api/bookings/staff/preview", { itemIds: [ids.photo], total: 400, address: "61 Far Rd, Faraway, MA" });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const area = p.json.deliveryArea as { outside: boolean; miles: number; warning: string };
  assert.deepEqual([area.outside, area.miles], [true, 61]);
  assert.equal(area.warning, "Outside the delivery area: 61 miles from 06032, over the 60 mile radius. You can still book it.");
  assert.equal((p.json.review as { required: boolean }).required, false, "not sent to review");
  const check = await post("/api/bookings/staff/address-check", { address: "61 Far Rd, Faraway, MA" });
  assert.match((check.json.deliveryArea as { warning: string }).warning, /^Outside the delivery area: 61 miles/);
});
