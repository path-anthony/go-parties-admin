// Block Y1. YouTube video links on items. First the link rule with no
// database, then over HTTP on a throwaway database: a link saves as its
// video id on create and on edit, blank clears it, anything else is refused
// with a clear message and changes nothing, and the public catalog, the
// packages feed and the Ask GO item shape carry the id. Every row made here
// is deleted at the end.
process.env.COOKIE_SECRET = "zz-test-cookie-secret-that-is-long-enough-32";
process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import { getDefaultAccount } from "../account.js";
import { runAsActor } from "../actor.js";
import { prisma } from "../db.js";
import { toPublicItem } from "../publicItem.js";
import itemsRouter from "../routes/items.js";
import publicItemsRouter from "../routes/publicItems.js";
import publicPackagesRouter, { clearPublicPackagesCache } from "../routes/publicPackages.js";
import { YOUTUBE_LINK_MESSAGE, parseYouTubeLink, youTubeWatchUrl } from "../youtube.js";

if (!/zz_scratch/.test(process.env.DATABASE_URL ?? "")) throw new Error("y1Video.test.ts runs only against a throwaway database (name containing zz_scratch)");

const ID = "dQw4w9WgXcQ";

describe("the YouTube link rule", () => {
  const ACCEPTED = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}`,
    `http://www.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `www.youtube.com/watch?v=${ID}`,
    `youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?v=${ID}&t=42s`,
    `https://www.youtube.com/watch?feature=shared&v=${ID}&list=PLabc`,
    `https://youtu.be/${ID}`,
    `youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=AbCdEf123&t=10`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://youtube.com/shorts/${ID}?feature=share`,
    `  https://youtu.be/${ID}  `,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`,
  ];
  for (const link of ACCEPTED) {
    test(`accepted: ${link.trim()}`, () => assert.deepEqual(parseYouTubeLink(link), { ok: true, videoId: ID }));
  }
  test("an id keeps its case, dashes and underscores", () => assert.deepEqual(parseYouTubeLink("https://youtu.be/a-B_c1D2e3F"), { ok: true, videoId: "a-B_c1D2e3F" }));
  test("blank, null and absent clear the video", () => {
    for (const v of ["", "   ", null, undefined]) assert.deepEqual(parseYouTubeLink(v), { ok: true, videoId: null });
  });

  const REFUSED: [string, unknown][] = [
    ["another site", `https://vimeo.com/${ID}`],
    ["a lookalike host", `https://youtube.com.evil.example/watch?v=${ID}`],
    ["a lookalike host ending in youtube.com", `https://notyoutube.com/watch?v=${ID}`],
    ["YouTube named only in the path", `https://example.com/youtube.com/watch?v=${ID}`],
    ["YouTube named only in the query", `https://example.com/?u=https://youtu.be/${ID}`],
    ["a login before the host", `https://youtube.com@evil.example/watch?v=${ID}`],
    ["a port", `https://www.youtube.com:8443/watch?v=${ID}`],
    ["a channel page", "https://www.youtube.com/@thegoeventgroup"],
    ["a playlist", "https://www.youtube.com/playlist?list=PLabcdefghijk"],
    ["an embed link", `https://www.youtube.com/embed/${ID}`],
    ["a live link", `https://www.youtube.com/live/${ID}`],
    ["the home page", "https://www.youtube.com/"],
    ["watch with no video", "https://www.youtube.com/watch"],
    ["watch with an empty video", "https://www.youtube.com/watch?v="],
    ["a short id", "https://youtu.be/abc123"],
    ["a long id", `https://youtu.be/${ID}extra`],
    ["an id with a bad character", "https://youtu.be/dQw4w9WgXc!"],
    ["extra path after a short link", `https://youtu.be/${ID}/more`],
    ["extra path after shorts", `https://www.youtube.com/shorts/${ID}/more`],
    ["YouTube Music", `https://music.youtube.com/watch?v=${ID}`],
    ["the no-cookie host", `https://www.youtube-nocookie.com/embed/${ID}`],
    ["a bare id", ID],
    ["plain words", "our promo video"],
    ["a script link", `javascript:alert(1)//youtu.be/${ID}`],
    ["another scheme", `ftp://youtu.be/${ID}`],
    ["a number", 12345],
    ["an object", { url: `https://youtu.be/${ID}` }],
    ["a very long string", `https://youtu.be/${ID}?x=${"a".repeat(600)}`],
  ];
  for (const [what, link] of REFUSED) {
    test(`refused: ${what}`, () => assert.deepEqual(parseYouTubeLink(link), { ok: false, error: YOUTUBE_LINK_MESSAGE }));
  }
  test("the message is one plain sentence with no em dash, and the staff link is the watch link", () => {
    assert.ok(!YOUTUBE_LINK_MESSAGE.includes(String.fromCharCode(8212)));
    assert.match(YOUTUBE_LINK_MESSAGE, /youtube\.com\/watch.*youtu\.be.*youtube\.com\/shorts/);
    assert.equal(youTubeWatchUrl(ID), `https://www.youtube.com/watch?v=${ID}`);
  });
});

// ---- over HTTP, on a throwaway database -------------------------------------------
const ZZ = "ZZY1";
let accountId = "";
let base = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
const made = { items: [] as string[], packages: [] as string[] };

before(async () => {
  accountId = (await getDefaultAccount()).id;
  const app = express();
  app.use(express.json({ limit: "4mb" }));
  app.use(cookieParser(process.env.COOKIE_SECRET));
  app.use("/api/items", publicItemsRouter);
  app.use("/api/items", (_req, _res, next) => runAsActor({ id: "zz-owner", name: "ZZ Owner", role: "Owner" }, () => next()), itemsRouter);
  app.use("/api/packages", publicPackagesRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  const p = await prisma.package.deleteMany({ where: { id: { in: made.packages } } });
  const i = await prisma.item.deleteMany({ where: { id: { in: made.items } } });
  const left = await prisma.item.count({ where: { name: { startsWith: ZZ } } });
  console.log(`# cleanup: ${p.count} packages, ${i.count} items; remaining ${left}`);
  await prisma.$disconnect();
});

const json = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${base}${path}`, { ...init, headers: { "Content-Type": "application/json" } });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
};
const post = (path: string, body: unknown) => json(path, { method: "POST", body: JSON.stringify(body) });
const patch = (path: string, body: unknown) => json(path, { method: "PATCH", body: JSON.stringify(body) });
type PublicItem = { id: string; youtubeVideoId: string | null };
const catalogItem = async (id: string) => ((await json(`/api/items/public?q=${encodeURIComponent(ZZ)}`)).json.items as PublicItem[]).find((i) => i.id === id);

let withVideo = "";
let without = "";

test("a link saves as its video id on create and on edit; blank clears it", async () => {
  const a = await post("/api/items", { name: `${ZZ} Photo Booth`, category: "Entertainment", price: 400, priceUnit: "per event", youtubeLink: `https://youtu.be/${ID}?si=track` });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  withVideo = a.json.id as string;
  made.items.push(withVideo);
  assert.equal(a.json.youtubeVideoId, ID);
  const b = await post("/api/items", { name: `${ZZ} Chair`, category: "Seating", price: 8, priceUnit: "each" });
  without = b.json.id as string;
  made.items.push(without);
  assert.equal(b.json.youtubeVideoId, null);

  const shorts = await patch(`/api/items/${without}`, { youtubeLink: "youtube.com/shorts/a-B_c1D2e3F" });
  assert.equal(shorts.status, 200, JSON.stringify(shorts.json));
  assert.equal(shorts.json.youtubeVideoId, "a-B_c1D2e3F");
  const watch = await patch(`/api/items/${without}`, { youtubeLink: `https://www.youtube.com/watch?v=${ID}&t=30s` });
  assert.equal(watch.json.youtubeVideoId, ID);
  const cleared = await patch(`/api/items/${without}`, { youtubeLink: "  " });
  assert.equal(cleared.json.youtubeVideoId, null);
  assert.equal((await prisma.item.findUniqueOrThrow({ where: { id: withVideo } })).youtubeVideoId, ID, "only the id is stored");
});

test("anything else is refused with a clear message and nothing changes", async () => {
  for (const bad of [`https://vimeo.com/${ID}`, `https://www.youtube.com/embed/${ID}`, "https://www.youtube.com/@thegoeventgroup", "our promo video", 7]) {
    const r = await patch(`/api/items/${withVideo}`, { youtubeLink: bad, name: `${ZZ} Renamed` });
    assert.equal(r.status, 400, String(bad));
    assert.deepEqual([r.json.error, r.json.field], [YOUTUBE_LINK_MESSAGE, "youtubeLink"]);
  }
  const row = await prisma.item.findUniqueOrThrow({ where: { id: withVideo } });
  assert.deepEqual([row.youtubeVideoId, row.name], [ID, `${ZZ} Photo Booth`], "a refused save changes nothing");
  const before = await prisma.item.count({ where: { name: { startsWith: ZZ } } });
  const c = await post("/api/items", { name: `${ZZ} Bad Link`, category: "Seating", price: 1, youtubeLink: "https://example.com/video" });
  assert.deepEqual([c.status, c.json.error], [400, YOUTUBE_LINK_MESSAGE]);
  assert.equal(await prisma.item.count({ where: { name: { startsWith: ZZ } } }), before, "no item is made");
  // The id cannot be set directly, only through a link.
  await patch(`/api/items/${without}`, { youtubeVideoId: "x".repeat(11) });
  assert.equal((await prisma.item.findUniqueOrThrow({ where: { id: without } })).youtubeVideoId, null);
});

test("the public catalog, the packages feed and the Ask GO shape carry the id, null when there is none", async () => {
  assert.equal((await catalogItem(withVideo))?.youtubeVideoId, ID);
  assert.equal((await catalogItem(without))?.youtubeVideoId, null);
  const pkg = await prisma.package.create({ data: { accountId, name: `${ZZ} Package`, price: 500, status: "Published", occasions: ["Birthday"], items: { create: [{ itemId: withVideo, quantity: 1 }, { itemId: without, quantity: 2 }] } } });
  made.packages.push(pkg.id);
  clearPublicPackagesCache();
  const feed = await json("/api/packages/public");
  const mine = (feed.json.packages as { id: string; items: { itemId: string; youtubeVideoId: string | null }[] }[]).find((p) => p.id === pkg.id)!;
  assert.deepEqual(Object.fromEntries(mine.items.map((i) => [i.itemId, i.youtubeVideoId])), { [withVideo]: ID, [without]: null });
  const shaped = toPublicItem({ id: "x", name: "n", category: "c", price: "1", priceUnit: null, photoUrl: null, skills: [], _count: { units: 1 }, addonGroups: [], youtubeVideoId: ID });
  assert.equal(shaped.youtubeVideoId, ID);
  // A hidden item's video never reaches the store.
  await patch(`/api/items/${withVideo}`, { hidden: true });
  assert.equal(await catalogItem(withVideo), undefined);
});
