import { Router } from "express";
import { getDefaultAccount } from "../account.js";
import { requireOwner } from "../auth.js";
import { CONTACT_HEADERS, FILTER_LABELS, buildContacts, contactCells, isContactFilter, leftOutSentence, type ContactFilter } from "../contactsExport.js";
import { toCsv } from "../csv.js";
import { prisma } from "../db.js";
import { optedOutSet } from "../optOuts.js";
import { audit } from "../users.js";

// Block M1. The customer list for Mailchimp. Owners only, on the server (the
// hidden button is a courtesy, not the control). Reads only; the one write
// is the line in the activity history saying who downloaded it and when.
const router = Router();
router.use(requireOwner);

async function load(filter: ContactFilter) {
  const account = await getDefaultAccount();
  const [customers, bookings, leads, optedOutPhones] = await Promise.all([
    prisma.customer.findMany({ where: { accountId: account.id }, select: { name: true, email: true, phone: true, createdAt: true } }),
    prisma.booking.findMany({ where: { accountId: account.id }, select: { customerName: true, email: true, phone: true, status: true, occasion: true, eventDate: true, createdAt: true, origin: true } }),
    prisma.lead.findMany({ where: { accountId: account.id }, select: { customerName: true, contact: true, status: true, source: true, occasion: true, createdAt: true } }),
    optedOutSet(account.id),
  ]);
  return buildContacts({ customers, bookings, leads, optedOutPhones }, filter);
}

const filterOf = (v: unknown): ContactFilter | null => (v === undefined ? "all" : isContactFilter(v) ? v : null);

// How many the file would hold and how many are left out, for the screen.
// Counts only: no name, email or phone. Not logged.
router.get("/summary", async (req, res) => {
  const filter = filterOf(req.query.filter);
  if (!filter) return res.status(400).json({ error: "filter must be all, booked or leads" });
  const out = await load(filter);
  res.setHeader("Cache-Control", "no-store");
  res.json({ filter, contacts: out.rows.length, leftOut: out.leftOut, sentence: leftOutSentence(out.leftOut) });
});

router.get("/export.csv", async (req, res) => {
  const filter = filterOf(req.query.filter);
  if (!filter) return res.status(400).json({ error: "filter must be all, booked or leads" });
  const out = await load(filter);
  await audit("downloaded the contact list", `${FILTER_LABELS[filter]}: ${out.rows.length} ${out.rows.length === 1 ? "contact" : "contacts"}. ${leftOutSentence(out.leftOut)}`);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="go-contacts-${filter}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Contacts-Count", String(out.rows.length));
  res.setHeader("X-Contacts-Left-Out-No-Email", String(out.leftOut.noEmail));
  res.setHeader("X-Contacts-Left-Out-Opted-Out", String(out.leftOut.optedOut));
  res.send(toCsv(CONTACT_HEADERS, out.rows.map(contactCells)));
});

export default router;
