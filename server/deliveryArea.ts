import { prisma } from "./db.js";
import { createNotifications } from "./notifications.js";
import { mapsConfigured, mapsFetch } from "./delivery.js";
import { safeErr } from "./log.js";
import { prettyPhone } from "./messageContext.js";
import { takeDaily } from "./usage.js";
import { MAPS_DAILY_CAP } from "./addressLookup.js";
import { type AreaVerdict, type Point, ZIP_PATTERN, areaVerdict, fillOutsideMessage, milesText, usable } from "./deliveryAreaRules.js";

// Block LAUNCH1. The delivery area: a straight line from the center of one
// ZIP (Settings > Booking rules) to the EVENT address, never the customer's
// home. At or under the radius is inside; 60.0 miles with a 60 mile radius
// books. Outside it the storefront takes no payment: the order becomes a
// request for staff ("Outside delivery area (74 miles)"). When the distance
// cannot be measured (no point for the address, or the ZIP's center could
// not be looked up) the order books as normal and staff are told.

export type { AreaStatus, AreaVerdict, Point } from "./deliveryAreaRules.js";
export { areaVerdict, distanceMiles, fillOutsideMessage, milesText, outsideReason, ZIP_PATTERN } from "./deliveryAreaRules.js";
// ---- the ZIP's center ------------------------------------------------------------------

// Looked up with the Geocoding API the first time it is needed after the ZIP
// is set, then kept on the account with the ZIP it belongs to. Never throws;
// null means "cannot be measured right now".
export async function deliveryCenter(accountId: string, now = new Date()): Promise<Point | null> {
  const a = await prisma.account.findUnique({ where: { id: accountId }, select: { deliveryCenterZip: true, deliveryCenterLat: true, deliveryCenterLng: true, deliveryCenterForZip: true } });
  if (!a) return null;
  if (a.deliveryCenterForZip === a.deliveryCenterZip && a.deliveryCenterLat !== null && a.deliveryCenterLng !== null) return { lat: a.deliveryCenterLat, lng: a.deliveryCenterLng };
  if (!ZIP_PATTERN.test(a.deliveryCenterZip) || !mapsConfigured()) return null;
  if (!(await takeDaily(accountId, "maps_lookup", MAPS_DAILY_CAP, now))) return null;
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("components", `postal_code:${a.deliveryCenterZip}|country:US`);
    url.searchParams.set("key", process.env.GOOGLE_MAPS_SERVER_KEY?.trim() ?? "");
    const res = await mapsFetch()(url.toString(), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Google answered ${res.status}`);
    const j = (await res.json()) as { status?: string; results?: { geometry?: { location?: { lat?: number; lng?: number } } }[] };
    const loc = j.status === "OK" ? j.results?.[0]?.geometry?.location : undefined;
    if (!usable(loc as Partial<Point>)) throw new Error(`Google answered ${j.status ?? "nothing"} for the ZIP`);
    const center = { lat: (loc as Point).lat, lng: (loc as Point).lng };
    // Kept only if the ZIP did not change while we asked.
    await prisma.account.updateMany({ where: { id: accountId, deliveryCenterZip: a.deliveryCenterZip }, data: { deliveryCenterLat: center.lat, deliveryCenterLng: center.lng, deliveryCenterForZip: a.deliveryCenterZip } });
    return center;
  } catch (err) {
    console.warn("[delivery-area] ZIP center lookup failed:", safeErr(err));
    return null;
  }
}

export type AreaCheck = AreaVerdict & { outside: boolean; message: string | null; centerZip: string };

// The one check every path calls: the price check, the hold, review
// requests, Ask GO, staff New booking, the pay link and a staff address edit.
export async function checkDeliveryArea(accountId: string, point: Partial<Point> | null | undefined, now = new Date()): Promise<AreaCheck> {
  const a = await prisma.account.findUniqueOrThrow({ where: { id: accountId }, select: { deliveryRadiusMiles: true, deliveryCenterZip: true, deliveryOutsideMessage: true, rushContactPhone: true } });
  const center = usable(point) ? await deliveryCenter(accountId, now) : null;
  const v = areaVerdict(center, a.deliveryRadiusMiles, point);
  const outside = v.status === "outside";
  return { ...v, outside, centerZip: a.deliveryCenterZip, message: outside ? fillOutsideMessage(a.deliveryOutsideMessage, prettyPhone(a.rushContactPhone ?? process.env.TWILIO_PHONE_NUMBER)) : null };
}

// What the storefront reads (the price check, the pay link): never the
// center's coordinates.
export const publicArea = (c: AreaCheck) => ({ status: c.status, outside: c.outside, miles: c.miles, radiusMiles: c.radiusMiles, message: c.message });

// Staff are told when a booking's distance could not be measured (it booked
// as normal) or when a booking is outside the area (a staff booking or a
// staff address change: never refused, only flagged). Once per booking and
// status. Never throws.
export async function flagDeliveryArea(b: { id: string; accountId: string; customerName: string }, area: AreaCheck): Promise<void> {
  if (area.status === "inside") return;
  const outside = area.status === "outside";
  await createNotifications([
    {
      accountId: b.accountId,
      type: outside ? "outside-delivery-area" : "delivery-area-unknown",
      title: outside ? "Outside the delivery area" : "Delivery distance not checked",
      body: outside
        ? `${b.customerName}: the event is ${milesText(area.miles as number)} from ${area.centerZip}, over the ${area.radiusMiles} mile radius.`
        : `${b.customerName}: the event address could not be measured from ${area.centerZip}. Check the distance by hand.`,
      link: `/bookings?booking=${b.id}`,
      bookingId: b.id,
      dedupeKey: `delivery-area:${area.status}:${b.id}`,
    },
  ]).catch(() => undefined);
}

// The owner's message as a customer reads it today, with the company phone.
export const outsideMessageFor = (s: { deliveryOutsideMessage: string; rushContactPhone: string | null }) => fillOutsideMessage(s.deliveryOutsideMessage, prettyPhone(s.rushContactPhone ?? process.env.TWILIO_PHONE_NUMBER));
