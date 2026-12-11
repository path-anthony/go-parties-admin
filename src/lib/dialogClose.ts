// Block BUG-ITEM. How an admin popup closes, in one place.
//
// 1. An outside click closes it only when the mouse was both pressed and
//    released on the backdrop. Pressing in a field and dragging out to select
//    text ends on the backdrop too, and the browser reports that as a click
//    on the backdrop; that is what closed the item window mid-edit.
// 2. Closing by any route (outside click, Escape, the close button) first
//    asks "You have unsaved changes. Discard them?" when something typed has
//    not been saved yet.
// 3. Only the popup on top answers Escape.
//
// What counts as unsaved (pure, so it can be tested without a browser):
//   "auto" mode: a field outside any <form> saves itself when it is left (the
//     admin's edit-in-place fields), and a select or checkbox outside a form
//     saves when it changes. So only the field being typed in can be unsaved.
//     A field inside a <form> is unsaved until that form is submitted.
//   "form" mode: the popup saves with its own button. Anything changed since
//     it opened (or since `markSaved`) is unsaved.

export type DialogMode = "auto" | "form";

export type FieldLike = {
  isConnected: boolean;
  type?: string;
  checked?: boolean;
  value: string;
  // Inside a <form> that saves on submit.
  inForm: boolean;
  // Typed into (text, number, date, textarea), not picked (select, checkbox).
  isTextual: boolean;
};

export const fieldValue = (f: Pick<FieldLike, "type" | "checked" | "value">): string => (f.type === "checkbox" || f.type === "radio" ? String(Boolean(f.checked)) : f.value);

// The fields a person types or picks in. Buttons, hidden and file inputs are
// not edits (a photo uploads the moment it is picked).
const NOT_A_FIELD = new Set(["hidden", "button", "submit", "reset", "file", "image"]);
export const isEditableType = (tag: string, type: string | undefined) => (tag === "TEXTAREA" || tag === "SELECT" ? true : tag === "INPUT" ? !NOT_A_FIELD.has((type ?? "text").toLowerCase()) : false);
export const isTextualType = (tag: string, type: string | undefined) => tag === "TEXTAREA" || (tag === "INPUT" && !["checkbox", "radio", "range", "color"].includes((type ?? "text").toLowerCase()));

// The record of every field's value when it was last known to be saved.
// Works on page elements through `describe`, and on plain objects in tests.
export class UnsavedTracker<E> {
  private saved = new Map<E, string>();
  private touched = false;
  private mode: DialogMode;
  private describe: (e: E) => FieldLike;
  constructor(mode: DialogMode, describe: (e: E) => FieldLike) {
    this.mode = mode;
    this.describe = describe;
  }

  // Before a field is first edited: remember what it held.
  seen(e: E) {
    if (!this.saved.has(e)) this.saved.set(e, fieldValue(this.describe(e)));
  }
  // Something was typed or picked.
  edited(e: E) {
    this.seen(e);
    this.touched = true;
    const f = this.describe(e);
    // A select or checkbox outside a form saves on change.
    if (this.mode === "auto" && !f.inForm && !f.isTextual) this.saved.set(e, fieldValue(f));
  }
  // The field was left: outside a form, leaving saves it.
  left(e: E) {
    const f = this.describe(e);
    if (this.mode === "auto" && !f.inForm) this.saved.set(e, fieldValue(f));
  }
  // A form inside the popup was submitted: its fields are saved.
  submitted(fields: E[]) {
    for (const e of fields) if (this.saved.has(e)) this.saved.set(e, fieldValue(this.describe(e)));
  }
  // The popup saved with its own button (form mode).
  markSaved() {
    this.touched = false;
    for (const e of this.saved.keys()) this.saved.set(e, fieldValue(this.describe(e)));
  }
  isDirty(): boolean {
    if (this.mode === "form" && !this.touched) return false;
    for (const [e, v] of this.saved) {
      const f = this.describe(e);
      if (!f.isConnected) {
        // Gone from the page (a wizard step, a closed sub-form). In form mode
        // what was typed there is still held by the popup, so it counts.
        if (this.mode === "form") return true;
        this.saved.delete(e);
        continue;
      }
      if (fieldValue(f) !== v) return true;
    }
    return false;
  }
}

// An outside click: pressed and released on the backdrop itself.
export const isOutsideClick = (pressedOnBackdrop: boolean, releasedOnBackdrop: boolean, clickOnBackdrop: boolean) => pressedOnBackdrop && releasedOnBackdrop && clickOnBackdrop;

// Popups open on top of each other (a booking from a lead). Only the top one
// answers Escape.
const stack: symbol[] = [];
export const dialogStack = {
  push(id: symbol) {
    stack.push(id);
  },
  remove(id: symbol) {
    const i = stack.lastIndexOf(id);
    if (i >= 0) stack.splice(i, 1);
  },
  isTop: (id: symbol) => stack[stack.length - 1] === id,
};

export const UNSAVED_QUESTION = "You have unsaved changes. Discard them?";
