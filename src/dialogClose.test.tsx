// Block BUG-ITEM: how an admin popup decides to close. The outside-click
// rule, what counts as unsaved in each kind of popup, and which popup
// answers Escape. Checked in a browser too (docs/bug-item/).
import assert from "node:assert/strict";
import { test } from "node:test";
import { UNSAVED_QUESTION, UnsavedTracker, dialogStack, isEditableType, isOutsideClick, isTextualType, type FieldLike } from "./lib/dialogClose.ts";

type F = FieldLike & { name: string };
const field = (name: string, over: Partial<F> = {}): F => ({ name, isConnected: true, type: "text", value: "", checked: false, inForm: false, isTextual: true, ...over });
const auto = () => new UnsavedTracker<F>("auto", (f) => f);
const form = () => new UnsavedTracker<F>("form", (f) => f);

test("an outside click is pressed and released on the backdrop, nothing else", () => {
  assert.equal(isOutsideClick(true, true, true), true);
  assert.equal(isOutsideClick(false, true, true), false, "pressed in a field, dragged out to select text, released on the backdrop: the bug");
  assert.equal(isOutsideClick(true, false, true), false, "pressed on the backdrop, released inside the panel");
  assert.equal(isOutsideClick(true, true, false), false);
});

test("which elements are fields", () => {
  assert.deepEqual(["text", "number", "date", "checkbox", undefined].map((t) => isEditableType("INPUT", t)), [true, true, true, true, true]);
  assert.deepEqual(["button", "submit", "hidden", "file"].map((t) => isEditableType("INPUT", t)), [false, false, false, false]);
  assert.deepEqual([isEditableType("TEXTAREA", undefined), isEditableType("SELECT", "select-one"), isEditableType("BUTTON", "button")], [true, true, false]);
  assert.deepEqual([isTextualType("INPUT", "number"), isTextualType("TEXTAREA", undefined), isTextualType("INPUT", "checkbox"), isTextualType("SELECT", "select-one")], [true, true, false, false]);
});

test("item window (saves as each field is left): only the field being typed in is unsaved", () => {
  const t = auto();
  const price = field("price", { value: "500", type: "number" });
  t.seen(price);
  assert.equal(t.isDirty(), false, "focusing or selecting text changes nothing");
  price.value = "650";
  t.edited(price);
  assert.equal(t.isDirty(), true, "typed, not yet left: an outside click, Escape or the X asks");
  price.value = "500";
  assert.equal(t.isDirty(), false, "typed back to what it was");
  price.value = "650";
  t.left(price);
  assert.equal(t.isDirty(), false, "left the field, which saved it");
});

test("a select or checkbox outside a form saves when it changes", () => {
  const t = auto();
  const unit = field("unit", { type: "select-one", value: "each", isTextual: false });
  t.seen(unit);
  unit.value = "per day";
  t.edited(unit);
  assert.equal(t.isDirty(), false);
  const hidden = field("hidden", { type: "checkbox", isTextual: false });
  t.seen(hidden);
  hidden.checked = true;
  t.edited(hidden);
  assert.equal(t.isDirty(), false);
});

test("a field inside a form is unsaved until the form is submitted, even after it is left", () => {
  const t = auto();
  const name = field("name", { inForm: true });
  t.seen(name);
  name.value = "Gold Chair";
  t.edited(name);
  t.left(name);
  assert.equal(t.isDirty(), true);
  t.submitted([name]);
  assert.equal(t.isDirty(), false);
  name.value = "Gold Chairs";
  assert.equal(t.isDirty(), true);
});

test("a field that has gone from the page no longer counts, in an item window", () => {
  const t = auto();
  const note = field("note", { inForm: true });
  t.seen(note);
  note.value = "typed";
  note.isConnected = false;
  assert.equal(t.isDirty(), false);
});

test("New booking (saves with its own button): any change counts until it is saved", () => {
  const t = form();
  const guests = field("guests", { value: "" });
  assert.equal(t.isDirty(), false, "nothing touched");
  t.seen(guests);
  guests.value = "80";
  t.edited(guests);
  t.left(guests);
  assert.equal(t.isDirty(), true, "leaving a field does not save it here");
  const unit = field("unit", { type: "select-one", value: "a", isTextual: false });
  t.seen(unit);
  unit.value = "b";
  t.edited(unit);
  guests.value = "";
  assert.equal(t.isDirty(), true, "the select still differs");
  unit.value = "a";
  assert.equal(t.isDirty(), false, "everything back as it was");
  unit.value = "b";
  t.markSaved();
  assert.equal(t.isDirty(), false, "saved");
  guests.value = "90";
  t.edited(guests);
  guests.isConnected = false;
  assert.equal(t.isDirty(), true, "a step that left the page still holds what was typed");
});

test("only the popup on top answers Escape", () => {
  const lead = Symbol("lead");
  const booking = Symbol("booking");
  dialogStack.push(lead);
  assert.equal(dialogStack.isTop(lead), true);
  dialogStack.push(booking);
  assert.deepEqual([dialogStack.isTop(lead), dialogStack.isTop(booking)], [false, true]);
  dialogStack.remove(booking);
  assert.equal(dialogStack.isTop(lead), true);
  dialogStack.remove(lead);
});

test("the question, word for word", () => {
  assert.equal(UNSAVED_QUESTION, "You have unsaved changes. Discard them?");
});
