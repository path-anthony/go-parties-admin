import { freeUnitsByItem } from "./availability.js";
import { crewFreeBySkill, freeForItem } from "./gigs.js";
import { countsAgainstStock } from "./pricing.js";
import { NO_STOCK_LIMIT, placesLeftByItem } from "./stock.js";

// How many of each item are free on a date: by unit, by the crew for every
// skill, or the tighter of the two; an item that holds no unit is free up to
// its daily maximum, or without limit; any daily maximum caps the rest. The
// public catalog (date-first browse) and Ask GO's offers (Block LAUNCH2) both
// read this, so they never disagree about what can be booked.
export type FreeItem = { id: string; skills: string[]; priceUnit: string | null; countsAgainstStock: boolean | null; maxPerDay: number | null; _count: { units: number } };

export async function freeOnDate(accountId: string, items: FreeItem[], dateText: string): Promise<Map<string, number>> {
  const [free, crew, places] = await Promise.all([
    freeUnitsByItem(accountId, dateText),
    crewFreeBySkill(accountId, dateText),
    placesLeftByItem(items.filter((i) => i.maxPerDay !== null), dateText),
  ]);
  const out = new Map<string, number>();
  for (const item of items) {
    const left = places.get(item.id) ?? null;
    if (!countsAgainstStock(item)) {
      out.set(item.id, left ?? NO_STOCK_LIMIT);
      continue;
    }
    const byStock = freeForItem(item, item._count.units, free.get(item.id) ?? 0, crew);
    out.set(item.id, left === null ? byStock : Math.min(byStock, left));
  }
  return out;
}
