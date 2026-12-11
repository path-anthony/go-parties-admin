// Block BUG-ITEM. A number field (a price, a quantity, a guest count) never
// changes under the mouse wheel. The browser changes a focused number field
// when the wheel turns over it, so a price could move while someone scrolled
// the item window. Here the wheel scrolls the page or the popup instead.
const scrollerOf = (el: Element | null): Element | null => {
  for (let e = el?.parentElement ?? null; e; e = e.parentElement) {
    const y = getComputedStyle(e).overflowY;
    if ((y === "auto" || y === "scroll") && e.scrollHeight > e.clientHeight) return e;
  }
  return document.scrollingElement;
};

export function installNumberWheelGuard(): () => void {
  const onWheel = (e: WheelEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== "number" || document.activeElement !== t) return;
    e.preventDefault();
    scrollerOf(t)?.scrollBy({ top: e.deltaY, left: e.deltaX });
  };
  document.addEventListener("wheel", onWheel, { passive: false });
  return () => document.removeEventListener("wheel", onWheel);
}
