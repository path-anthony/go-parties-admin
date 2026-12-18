// Block LAUNCH2. Ask GO suggests, the customer decides. First the offer rules
// with no database (reading a yes, a no, "the second one"; a plain add; the
// signed offer id), then the route on a throwaway database with the model
// replaced: questions get offers and change nothing, a yes adds exactly what
// was offered, a no adds nothing, a plain "add a slide" adds directly,
// removing works, and a logistics question changes nothing. No test calls
// Anthropic.
process.env.COOKIE_SECRET = "zz-test-cookie-secret-that-is-long-enough-32";
process.env.NODE_ENV = "test";
delete process.env.ANTHROPIC_API_KEY;

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import express from "express";
import { getDefaultAccount } from "../account.js";
import { isDirectAdd, readOffer, readOfferAnswer, signOffer } from "../askOffer.js";
import { prisma } from "../db.js";
import recommendRouter, { setAskGoModel } from "../routes/recommend.js";

if (!/zz_scratch/.test(process.env.DATABASE_URL ?? "")) throw new Error("launch2.test.ts runs only against a throwaway database (name containing zz_scratch)");

describe("the offer rules", () => {
  const single = { kind: "single" as const, items: [{ id: "p", name: "Photo Booth" }] };
  const choice = { kind: "choice" as const, items: [{ id: "a", name: "Unicorn Bounce House" }, { id: "b", name: "Castle Bounce House" }, { id: "c", name: "Dino Combo Slide" }] };
  const lineup = { kind: "lineup" as const, items: [{ id: "x", name: "DJ Package" }, { id: "y", name: "Photo Booth" }, { id: "z", name: "Cotton Candy" }] };
  const read = (t: string, o: typeof single | typeof choice | typeof lineup) => {
    const r = readOfferAnswer(t, o);
    return "ids" in r ? `${r.answer}:${r.ids.join(",")}` : r.answer;
  };
  test("yes, no and which one", () => {
    for (const t of ["yes", "Sure!", "add it", "yeah let's do it", "sounds good"]) assert.equal(read(t, single), "all", t);
    for (const t of ["no", "not that", "something else?", "No thanks, what else do you have", "nah"]) assert.equal(read(t, single), "no", t);
    assert.equal(read("the second one", choice), "some:b");
    assert.equal(read("the unicorn one please", choice), "some:a");
    assert.equal(read("1 and 3", choice), "some:a,c");
    assert.equal(read("all of them", choice), "all");
    assert.equal(read("none of these", choice), "no");
    assert.equal(read("yes", lineup), "all");
    assert.equal(read("looks good", lineup), "all");
    assert.equal(read("yes but not the DJ", lineup), "some:y,z");
    assert.equal(read("just the photo booth", lineup), "some:y");
  });
  test("an unclear answer gets one question; a new request is not an answer", () => {
    assert.equal(read("yes", choice), "unclear", "yes to a choice of three: which one?");
    assert.equal(read("maybe", choice), "unclear");
    assert.equal(read("Do you have face painting?", choice), "other");
    assert.equal(read("We have 15 kids coming", choice), "other", "a number in a sentence picks nothing");
  });
  test("a plain add, and what is a request for ideas instead", () => {
    for (const t of ["add a slide", "put the slide in", "Can you add a bounce house?", "add the photo booth please"]) assert.equal(isDirectAdd(t), true, t);
    for (const t of ["add some games", "What about a photo booth?", "Do you have cartoon inflatables?", "What bar options do you have?", "remove the bar", "anything for the adults?"]) assert.equal(isDirectAdd(t), false, t);
  });
  test("the offer id is signed and expires", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const id = signOffer({ kind: "choice", ids: ["a", "b"], reasons: ["fun", "fits"] }, "secret", now);
    assert.deepEqual(readOffer(id, "secret", now), { kind: "choice", ids: ["a", "b"], reasons: ["fun", "fits"] });
    assert.equal(readOffer(id, "another secret", now), null, "a different key");
    const [body, mac] = id.split(".");
    const forged = Buffer.from(JSON.stringify({ k: "lineup", i: ["a", "b", "z"], t: now.getTime() })).toString("base64url");
    assert.equal(readOffer(`${forged}.${mac}`, "secret", now), null, "changed items");
    assert.equal(readOffer(`${body}.${mac}`, "secret", new Date(now.getTime() + 25 * 3_600_000)), null, "older than a day");
    assert.equal(readOffer("nonsense", "secret", now), null);
  });
});

// ---- the route, with the model replaced --------------------------------------------
const ZZ = "ZZL2";
let accountId = "";
let base = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
const ids: Record<string, string> = {};
let seen: Anthropic.MessageCreateParamsNonStreaming[] = [];
type ToolInput = Record<string, unknown>;
const model = (...inputs: ToolInput[]) => {
  seen = [];
  setAskGoModel(async (request) => {
    seen.push(request);
    const input = inputs[Math.min(seen.length - 1, inputs.length - 1)];
    return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_zz", name: "respond_to_party_request", input }] } as unknown as Pick<Anthropic.Message, "content" | "stop_reason">;
  });
};
const reply = (over: ToolInput): ToolInput => ({ ready: true, message: "Here is what I have in mind for the party.", cart_action: "none", item_ids: [], offer: [], offer_kind: "none", suggest_concierge: false, suggestions: [], ...over });
type Offer = { id: string; kind: string; question: string; items: { id: string; name: string; price: number; priceUnit: string | null; photoUrl: string | null; reason: string }[]; total: number | null };
type Reply = { ready: boolean; message: string; cartAction: string; offer: Offer | null; offerAnswer: string | null; items?: { id: string }[]; added?: string[]; removed?: string[] };
const ask = async (messages: { role: string; content: string }[], extra: Record<string, unknown> = {}) => {
  const r = await fetch(`${base}/api/recommend`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages, ...extra }) });
  return { status: r.status, json: (await r.json()) as Reply };
};
const systemText = (r: Anthropic.MessageCreateParamsNonStreaming) => (r.system as Anthropic.TextBlockParam[]).map((b) => b.text).join("\n");
const talk = (...lines: string[]) => lines.map((content, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content }));
const cartIds = (r: Reply) => (r.items ?? []).map((i) => i.id).sort();

before(async () => {
  accountId = (await getDefaultAccount()).id;
  await prisma.item.deleteMany({ where: { name: { startsWith: ZZ } } });
  const mk = async (key: string, name: string, category: string, price: number, audience: string, units = 3) => {
    ids[key] = (await prisma.item.create({ data: { accountId, name: `${ZZ} ${name}`, category, price, priceUnit: "each", audience, units: { create: Array.from({ length: units }, (_, i) => ({ label: String(i + 1) })) } } })).id;
  };
  await mk("photo", "Photo Booth", "Photo and Video", 400, "all_ages");
  await mk("bar", "Portable Bar", "Bar and Cigar", 225, "all_ages");
  await mk("slide", "Dino Water Slide", "Inflatables", 450, "kids");
  await mk("candy", "Cotton Candy", "Fun Foods", 150, "all_ages");
  await mk("dj", "DJ Package", "DJ and AV", 600, "all_ages");
  for (const [k, n] of [["cartoon1", "Cartoon Castle Bounce House"], ["cartoon2", "Cartoon Unicorn Bounce House"], ["cartoon3", "Cartoon Dino Bounce House"], ["cartoon4", "Cartoon Pirate Bounce House"], ["cartoon5", "Cartoon Robot Bounce House"]]) await mk(k, n, "Inflatables", 300, "kids");
  await mk("wrecking", "Wrecking Ball Inflatable", "Inflatables", 700, "adults_only");
  await mk("soldout", "Sold Out Popcorn", "Fun Foods", 90, "all_ages", 0);
  const app = express();
  app.use(express.json({ limit: "48kb" }));
  // Staff, so the bot check and the public daily cap are out of the way.
  app.use("/api/recommend", (_req, res, next) => {
    res.locals.isAdmin = true;
    next();
  }, recommendRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  setAskGoModel(null);
  const gone = await prisma.item.deleteMany({ where: { name: { startsWith: ZZ } } });
  console.log("# cleanup", JSON.stringify({ items: gone.count, remaining: await prisma.item.count({ where: { name: { startsWith: ZZ } } }), leads: (await prisma.lead.deleteMany({ where: { accountId, theme: { contains: "ZZL2" } } })).count }));
  await prisma.$disconnect();
});

const party = talk("ZZL2 graduation party for 40 in the backyard, about $2500, on grass", "Here is a lineup that fits.");

let photoOffer = "";
test('"What about a photo booth?" offers it and adds nothing', async () => {
  model(reply({ ready: true, message: "A photo booth would be a hit with this crowd. Want me to add it?", offer: [{ id: ids.photo, reason: "Guests leave with prints and it fills the quiet stretch after dinner." }], offer_kind: "single" }));
  const r = await ask([...party, { role: "user", content: "What about a photo booth?" }], { cart: [{ itemId: ids.dj }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.cartAction, r.json.items, r.json.ready], ["none", undefined, false]);
  const o = r.json.offer as Offer;
  assert.deepEqual([o.kind, o.question, o.items.map((i) => i.id), o.items[0].reason, o.items[0].price, o.items[0].name, o.total], ["single", "Want me to add it?", [ids.photo], "Guests leave with prints and it fills the quiet stretch after dinner.", 400, `${ZZ} Photo Booth`, 400]);
  assert.match(o.id, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  photoOffer = o.id;
});

test("the model 'adding' on a question becomes an offer, and the reply never says it was added", async () => {
  model(reply({ message: "Added a photo booth for you.", cart_action: "add", item_ids: [ids.photo] }));
  const r = await ask([...party, { role: "user", content: "What about a photo booth?" }], { cart: [{ itemId: ids.dj }] });
  assert.equal(r.json.cartAction, "none");
  assert.equal(r.json.items, undefined);
  assert.deepEqual(r.json.offer?.items.map((i) => i.id), [ids.photo]);
  assert.equal(seen.length, 3, "asked again with a correction");
  assert.match(systemText(seen[1]), /did not plainly ask you to add anything/);
  assert.equal(r.json.message, `Here's an idea for your party: ${ZZ} Photo Booth. Want me to add it?`);
});

test('then "yes" adds it', async () => {
  model(reply({ message: "Done, the photo booth is in your cart. Anything else?" }));
  const r = await ask([...party, { role: "user", content: "What about a photo booth?" }, { role: "assistant", content: "A photo booth would be a hit. Want me to add it?" }, { role: "user", content: "yes" }], { cart: [{ itemId: ids.dj }], offer: { id: photoOffer } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.cartAction, r.json.offerAnswer, r.json.added], ["add", "accepted", [ids.photo]]);
  assert.deepEqual(cartIds(r.json), [ids.dj, ids.photo].sort());
  assert.match(systemText(seen[0]), /The customer said yes to: ZZL2 Photo Booth\. The server has added them/);
  assert.match(systemText(seen[0]), new RegExp(`id: ${ids.photo}, ZZL2 Photo Booth`), "the cart the model sees already has it");
});

test('"no" adds nothing', async () => {
  model(reply({ message: "No problem. A cotton candy station could be fun instead. Want me to add it?", offer: [{ id: ids.candy, reason: "A sweet treat guests can grab anytime." }], offer_kind: "single" }));
  const r = await ask([...party, { role: "user", content: "What about a photo booth?" }, { role: "assistant", content: "Want me to add it?" }, { role: "user", content: "no thanks" }], { cart: [{ itemId: ids.dj }], offer: { id: photoOffer } });
  assert.deepEqual([r.json.cartAction, r.json.offerAnswer, r.json.items], ["none", "declined", undefined]);
  assert.match(systemText(seen[0]), /said no to your offer of: ZZL2 Photo Booth\. Nothing was added/);
  assert.deepEqual(r.json.offer?.items.map((i) => i.id), [ids.candy], "it can offer something different");
});

test('"Do you have cartoon inflatables?" offers up to 4 kids or all-ages inflatables and adds nothing', async () => {
  const offered = ["cartoon1", "cartoon2", "wrecking", "cartoon3", "cartoon4", "cartoon5"].map((k) => ({ id: ids[k], reason: "Bright and fun for little ones." }));
  model(reply({ message: "We have a few cartoon bounce houses. Would any of these work for your party?", offer: offered, offer_kind: "choice" }), reply({ message: "We have a few cartoon bounce houses. Would any of these work for your party?", offer: offered.filter((o) => o.id !== ids.wrecking), offer_kind: "choice" }));
  const r = await ask(talk("ZZL2 birthday for my 6 year old, 15 kids, $1200", "Here are some ideas.", "Do you have cartoon inflatables?"));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.cartAction, r.json.items], ["none", undefined]);
  const o = r.json.offer as Offer;
  assert.equal(o.kind, "choice");
  assert.equal(o.question, "Would any of these work for your party?");
  assert.equal(o.items.length, 4);
  assert.ok(!o.items.some((i) => i.id === ids.wrecking), "never an adults only item for a kids party");
  assert.doesNotMatch(systemText(seen[0]), /Wrecking Ball/, "the model never sees it");
});

test("a yes to a choice without saying which gets one question, and the same offer stays", async () => {
  model(reply({ message: "We have a few. Which ones do you like?", offer: [{ id: ids.cartoon1, reason: "Classic." }, { id: ids.cartoon2, reason: "Sparkly." }], offer_kind: "choice" }));
  const first = await ask(talk("ZZL2 birthday for my 6 year old", "Ideas.", "Do you have cartoon inflatables?"));
  const id = (first.json.offer as Offer).id;
  model(reply({ message: "Happy to. Which one would you like, the castle or the unicorn?" }));
  const r = await ask(talk("ZZL2 birthday for my 6 year old", "Ideas.", "Do you have cartoon inflatables?", "Would any of these work?", "yes"), { offer: { id } });
  assert.deepEqual([r.json.cartAction, r.json.offerAnswer, r.json.items], ["none", "unclear", undefined]);
  assert.equal(r.json.offer?.id, id);
  assert.deepEqual(r.json.offer?.items.map((i) => [i.id, i.reason]), [[ids.cartoon1, "Classic."], [ids.cartoon2, "Sparkly."]]);
  assert.match(systemText(seen[0]), /It is not clear which of your offered items the customer wants \(1\. ZZL2 Cartoon Castle Bounce House; 2\. ZZL2 Cartoon Unicorn Bounce House\)/);
  // "the second one" then adds only that one.
  model(reply({ message: "The unicorn bounce house is in your cart." }));
  const pick = await ask(talk("ZZL2 birthday for my 6 year old", "Ideas.", "Do you have cartoon inflatables?", "Would any of these work?", "the second one"), { offer: { id } });
  assert.deepEqual([pick.json.cartAction, cartIds(pick.json)], ["add", [ids.cartoon2]]);
});

test("a lineup offer followed by yes adds all of it", async () => {
  model(reply({ message: "Here's a lineup for 40 graduates and family. Want me to add these to your cart?", offer: [{ id: ids.dj, reason: "Music all night." }, { id: ids.photo, reason: "Pictures to keep." }, { id: ids.candy, reason: "A sweet extra." }], offer_kind: "lineup" }));
  const first = await ask(talk("ZZL2 graduation party for 40, $2500, backyard on grass, March 14"));
  assert.deepEqual([first.json.cartAction, first.json.items], ["none", undefined]);
  const o = first.json.offer as Offer;
  assert.deepEqual([o.kind, o.question, o.items.length, o.total], ["lineup", "Want me to add these to your cart?", 3, 1150]);
  model(reply({ message: "All three are in your cart now. Anything else?" }));
  const r = await ask(talk("ZZL2 graduation party for 40, $2500, backyard on grass, March 14", "Here's a lineup. Want me to add these to your cart?", "yes"), { offer: { id: o.id } });
  assert.deepEqual([r.json.cartAction, r.json.offerAnswer], ["add", "accepted"]);
  assert.deepEqual(cartIds(r.json), [ids.dj, ids.photo, ids.candy].sort());
});

test("the store's Add buttons: only what was offered and picked is added, and a forged offer does nothing", async () => {
  model(reply({ message: "Here's a lineup. Want me to add these to your cart?", offer: [{ id: ids.dj, reason: "" }, { id: ids.photo, reason: "" }, { id: ids.candy, reason: "" }], offer_kind: "lineup" }));
  const o = (await ask(talk("ZZL2 graduation party for 40, $2500"))).json.offer as Offer;
  model(reply({ message: "Added the DJ and the cotton candy." }));
  const r = await ask(talk("ZZL2 graduation party for 40, $2500", "Want me to add these?", "Add the DJ and the cotton candy"), { offer: { id: o.id, accept: [ids.dj, ids.candy, ids.wrecking] } });
  assert.deepEqual(cartIds(r.json), [ids.dj, ids.candy].sort(), "the wrecking ball was never offered");
  const forged = signOffer({ kind: "lineup", ids: [ids.bar] }, "not the server's key");
  model(reply({ message: "Sure, what else are you thinking about?" }));
  const f = await ask(talk("ZZL2 graduation party for 40, $2500", "Want me to add these?", "yes"), { offer: { id: forged, accept: [ids.bar] } });
  assert.deepEqual([f.json.cartAction, f.json.offerAnswer, f.json.items], ["none", null, undefined]);
  // Decline from the store.
  model(reply({ message: "No problem. What else can I help with?" }));
  const d = await ask(talk("ZZL2 graduation party for 40, $2500", "Want me to add these?", "Not these"), { offer: { id: o.id, decline: true } });
  assert.deepEqual([d.json.cartAction, d.json.offerAnswer], ["none", "declined"]);
});

test('"add a slide" adds directly', async () => {
  model(reply({ message: "The dino water slide is in your cart.", cart_action: "add", item_ids: [ids.slide] }));
  const r = await ask(talk("ZZL2 birthday for my 7 year old, 20 kids", "Here are some ideas.", "add a slide"), { cart: [{ itemId: ids.cartoon1 }] });
  assert.deepEqual([r.json.cartAction, r.json.added], ["add", [ids.slide]]);
  assert.deepEqual(cartIds(r.json), [ids.cartoon1, ids.slide].sort());
  assert.equal(seen.length, 1);
});

test('"remove the bar" removes it', async () => {
  model(reply({ message: "The portable bar is out of your cart.", cart_action: "remove", item_ids: [ids.bar] }));
  const r = await ask([...party, { role: "user", content: "remove the bar" }], { cart: [{ itemId: ids.bar }, { itemId: ids.photo }] });
  assert.deepEqual([r.json.cartAction, r.json.removed], ["remove", [ids.bar]]);
  assert.deepEqual(cartIds(r.json), [ids.photo]);
});

test('"what if it rains?" changes nothing', async () => {
  model(reply({ message: "Added a tent so you're covered.", cart_action: "add", item_ids: [ids.photo] }), reply({ message: "If it rains we set up under cover or move the date with you at no charge." }));
  const r = await ask([...party, { role: "user", content: "what if it rains?" }], { cart: [{ itemId: ids.dj }] });
  assert.deepEqual([r.json.cartAction, r.json.items, r.json.offer], ["none", undefined, null]);
  assert.equal(r.json.message, "If it rains we set up under cover or move the date with you at no charge.");
});

test("with a date, only items free that day are offered", async () => {
  const offer = reply({ message: "Popcorn would be fun. Want me to add it?", offer: [{ id: ids.soldout, reason: "A classic snack." }], offer_kind: "single" });
  model(offer);
  const undated = await ask(talk("ZZL2 movie night for 20", "Ideas.", "Any snacks?"));
  assert.deepEqual(undated.json.offer?.items.map((i) => i.id), [ids.soldout]);
  model(offer);
  const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const dated = await ask(talk("ZZL2 movie night for 20", "Ideas.", "Any snacks?"), { eventDate: day });
  assert.equal(dated.json.offer, null, "it has no units free that day");
  assert.match(systemText(seen[0]), new RegExp(`The party is on ${day}\\. The catalog above holds only items free that day\\.`));
  assert.doesNotMatch(systemText(seen[0]), /Sold Out Popcorn/);
  assert.match(dated.json.message, /couldn't find a match/);
});
