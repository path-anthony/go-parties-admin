// Block Y1: the "YouTube video link" field in Inventory > Items shows its
// label, its help line and the saved video as a link staff can read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { YouTubeField } from "./components/ItemModal.tsx";
import type { Item } from "./lib/types.ts";

const item = (youtubeVideoId: string | null) => ({ id: "i1", name: "Photo Booth", youtubeVideoId }) as unknown as Item;
const noop = async () => {};

test("the field has its label and help text, and is empty when the item has no video", () => {
  const html = renderToStaticMarkup(createElement(YouTubeField, { item: item(null), onSave: noop }));
  assert.match(html, /YouTube video link/);
  assert.match(html, /Paste a YouTube link\. It shows on the store under this item\./);
  assert.match(html, /aria-label="YouTube video link for Photo Booth"/);
  assert.match(html, /value=""/);
});

test("a saved video shows as its watch link", () => {
  const html = renderToStaticMarkup(createElement(YouTubeField, { item: item("dQw4w9WgXcQ"), onSave: noop }));
  assert.match(html, /value="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ"/);
});
