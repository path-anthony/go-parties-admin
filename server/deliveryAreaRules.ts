// Block LAUNCH1. The delivery area rules, pure (no database), so the tier
// rule and its tests can use them. The checks that read Settings and look up
// the ZIP are in deliveryArea.ts.
export type Point = { lat: number; lng: number };
export type AreaStatus = "inside" | "outside" | "unknown";
export type AreaVerdict = { status: AreaStatus; miles: number | null; radiusMiles: number };

const EARTH_RADIUS_MILES = 3958.7613;
const rad = (d: number) => (d * Math.PI) / 180;

// Great-circle distance in miles (haversine).
export function distanceMiles(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const usable = (p: Partial<Point> | null | undefined): p is Point => !!p && typeof p.lat === "number" && typeof p.lng === "number" && Number.isFinite(p.lat) && Number.isFinite(p.lng);

// Tenths of a mile, so 60.04 is 60 (inside) and the sentence never says
// "60 miles" for something that was refused.
const tenths = (m: number) => Math.round(m * 10) / 10;

export function areaVerdict(center: Point | null, radiusMiles: number, point: Partial<Point> | null | undefined): AreaVerdict {
  if (!usable(center) || !usable(point)) return { status: "unknown", miles: null, radiusMiles };
  const miles = tenths(distanceMiles(center, point));
  return { status: miles <= radiusMiles ? "inside" : "outside", miles, radiusMiles };
}

// "61 miles", "60.4 miles".
export const milesText = (m: number) => `${Number.isInteger(m) ? m : m.toFixed(1)} miles`;
// The reason staff read on the request.
export const outsideReason = (miles: number) => `Outside delivery area (${milesText(miles)})`;

// The owner's message with {{phone}} filled from the company phone.
export function fillOutsideMessage(template: string, phone: string | null | undefined): string {
  const p = phone?.trim() ?? "";
  return template.replace(/\{\{\s*phone\s*\}\}/g, p || "our office").replace(/\s+/g, " ").trim();
}

export const ZIP_PATTERN = /^\d{5}$/;

