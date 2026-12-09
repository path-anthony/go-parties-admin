// Block M1. The customer list download. First the rules with no database,
// then over HTTP on a throwaway database: Owners only, one row per email,
// no-email and opted-out people left out and counted, the three filters,
// and a line in the activity history for each download. Every row made here
// is deleted at the end.
process.env.COOKIE_SECRET = "zz-test-cookie-secret-that-is-long-enough-32";
process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import express from "express";
import { getDefaultAccount } from "../account.js";
import { runAsActor } from "../actor.js";
import { CONTACT_HEADERS, buildContacts, contactCells, leftOutSentence, splitName, tenDigits, type ContactInput } from "../contactsExport.js";
import { toCsv } from "../csv.js";
import { prisma } from "../db.js";
import contactsRouter from "../routes/contacts.js";

if (!/zz_scratch/.test(process.env.DATABASE_URL ?? "")) throw new Error("m1Contacts.test.ts runs only against a throwaway database (name containing zz_scratch)");

const at = (d: string) => new Date(`${d}T12:00:00Z`);

describe("the contact list rules", () => {
  const input = (): ContactInput => ({
    customers: [
      { name: "Dana Lee", email: "Dana@Example.com", phone: "8605550111", createdAt: at("2026-03-01") },
      { name: null, email: "account-only@example.com", phone: "8605550199", createdAt: at("2026-05-05") },
    ],
    bookings: [
      { customerName: "Dana L.", email: "dana@example.com", phone: "(860) 555-0111", status: "Signed", occasion: "Wedding", eventDate: at("2026-09-12"), createdAt: at("2026-04-01"), origin: "storefront" },
      { customerName: "Dana L.", email: "dana@example.com", phone: "8605550111", status: "Completed", occasion: "Birthday", eventDate: at("2025-06-01"), createdAt: at("2025-05-01"), origin: "staff" },
      { customerName: "Cal Celled", email: "cal@example.com", phone: "8605550122", status: "Cancelled", occasion: "Graduation", eventDate: at("2026-07-04"), createdAt: at("2026-06-01"), origin: "staff" },
      { customerName: "Pat Phone", email: null, phone: "8605550133", status: "Held", occasion: null, eventDate: at("2026-10-10"), createdAt: at("2026-08-01"), origin: "staff" },
      { customerName: "Stan Stopped", email: "stan@example.com", phone: "8605550144", status: "Signed", occasion: "Corporate", eventDate: at("2026-11-11"), createdAt: at("2026-08-02"), origin: "staff" },
    ],
    leads: [
      { customerName: "Dana Lee", contact: "8605550111 · dana@example.com", status: "Booked", source: "ask-go", occasion: "Wedding", createdAt: at("2026-02-20") },
      { customerName: "Lena Lead", contact: "lena@example.com", status: "Contacted", source: "website", occasion: "Baby shower", createdAt: at("2026-08-08") },
      { customerName: "Mary Ann Smith", contact: "mary@example.com, 860-555-0155", status: "New", source: "concierge", occasion: null, createdAt: at("2026-08-09") },
      { customerName: "Only Phone", contact: "860-555-0166", status: "New", source: "manual", occasion: null, createdAt: at("2026-08-10") },
      { customerName: "Nobody", contact: null, status: "New", source: "ask-go", occasion: null, createdAt: at("2026-08-11") },
      { customerName: "Oscar Out", contact: "oscar@example.com 8605550177", status: "New", source: "website", occasion: null, createdAt: at("2026-08-12") },
      { customerName: "=cmd()", contact: "formula@example.com", status: "Lost", source: "storefront", occasion: null, createdAt: at("2026-08-13") },
    ],
    optedOutPhones: new Set(["+18605550144", "+18605550177"]),
  });

  test("one row per unique email, merged across an account, bookings and a lead", () => {
    const { rows } = buildContacts(input(), "all");
    assert.deepEqual(rows.map((r) => r.email), ["account-only@example.com", "cal@example.com", "dana@example.com", "formula@example.com", "lena@example.com", "mary@example.com"]);
    const dana = rows.find((r) => r.email === "dana@example.com")!;
    assert.deepEqual(contactCells(dana), ["dana@example.com", "Dana", "Lee", "8605550111", "Ask GO", "Booked", "Wedding", "2026-09-12", "2025-05-01"]);
  });
  test("status, source and names for each kind of person", () => {
    const by = Object.fromEntries(buildContacts(input(), "all").rows.map((r) => [r.email, r]));
    assert.deepEqual(contactCells(by["account-only@example.com"]), ["account-only@example.com", "", "", "8605550199", "Store account", "Account only", "", "", "2026-05-05"]);
    assert.deepEqual(contactCells(by["cal@example.com"]), ["cal@example.com", "Cal", "Celled", "8605550122", "Staff", "Cancelled", "Graduation", "", "2026-06-01"]);
    assert.deepEqual(contactCells(by["lena@example.com"]), ["lena@example.com", "Lena", "Lead", "", "Website", "Contacted", "Baby shower", "", "2026-08-08"]);
    assert.deepEqual(contactCells(by["mary@example.com"]).slice(0, 6), ["mary@example.com", "Mary", "Ann Smith", "8605550155", "Talk to us", "New"]);
  });
  test("no email and opted out are left out and counted", () => {
    const { rows, leftOut } = buildContacts(input(), "all");
    assert.deepEqual(leftOut, { noEmail: 3, optedOut: 2 }, "Pat, Only Phone and Nobody (no contact at all); Stan and Oscar.");
    assert.ok(!rows.some((r) => ["stan@example.com", "oscar@example.com"].includes(r.email)));
    assert.equal(leftOutSentence(leftOut), "Left out: 3 people with no email, 2 people who opted out.");
    assert.equal(leftOutSentence({ noEmail: 1, optedOut: 0 }), "Left out: 1 person with no email, 0 people who opted out.");
    assert.equal(leftOutSentence({ noEmail: 0, optedOut: 0 }), "Nobody was left out.");
  });
  test("an opt-out on any of a person's phones leaves the email out", () => {
    const i = input();
    i.optedOutPhones = new Set(["+18605550155"]);
    assert.ok(!buildContacts(i, "all").rows.some((r) => r.email === "mary@example.com"));
  });
  test("a phone-only record of somebody already known by email is not counted as missing an email", () => {
    const i = input();
    i.leads.push({ customerName: "Dana", contact: "860 555 0111", status: "New", source: "manual", occasion: null, createdAt: at("2026-08-20") });
    assert.equal(buildContacts(i, "all").leftOut.noEmail, 3);
  });
  test("the filters: booked is a booking that was not cancelled; leads not booked is everyone else", () => {
    const booked = buildContacts(input(), "booked");
    assert.deepEqual(booked.rows.map((r) => r.email), ["dana@example.com"]);
    assert.deepEqual(booked.leftOut, { noEmail: 1, optedOut: 1 }, "Pat, Stan");
    const leads = buildContacts(input(), "leads");
    assert.deepEqual(leads.rows.map((r) => r.email), ["account-only@example.com", "cal@example.com", "formula@example.com", "lena@example.com", "mary@example.com"]);
    assert.deepEqual(leads.leftOut, { noEmail: 2, optedOut: 1 }, "Only Phone and Nobody, Oscar");
    const all = buildContacts(input(), "all");
    assert.equal(all.rows.length, booked.rows.length + leads.rows.length);
  });
  test("a bad email is not an email; names and phones", () => {
    const i = input();
    i.leads.push({ customerName: "Bad", contact: "not-an-email@", status: "New", source: "website", occasion: null, createdAt: at("2026-08-21") });
    assert.equal(buildContacts(i, "all").rows.length, 6);
    assert.deepEqual([splitName("  Dana   Lee "), splitName("Cher"), splitName(null)], [{ first: "Dana", last: "Lee" }, { first: "Cher", last: "" }, { first: "", last: "" }]);
    assert.deepEqual([tenDigits("+1 (860) 555-0111"), tenDigits("555-0111"), tenDigits(null)], ["8605550111", null, null]);
  });
  test("the file: Mailchimp's headers first, and a cell that looks like a formula is made text", () => {
    assert.deepEqual(CONTACT_HEADERS, ["Email Address", "First Name", "Last Name", "Phone Number", "Source", "Status", "Occasion", "Last event date", "Created"]);
    const csv = toCsv(CONTACT_HEADERS, buildContacts(input(), "all").rows.map(contactCells));
    const lines = csv.trimEnd().split("\n");
    assert.equal(lines[0], "Email Address,First Name,Last Name,Phone Number,Source,Status,Occasion,Last event date,Created");
    assert.equal(lines.length, 7);
    assert.ok(lines.some((l) => l.startsWith("formula@example.com,'=cmd()")));
  });
});

// ---- over HTTP, on a throwaway database -------------------------------------------
const ZZ = "ZZM1";
let accountId = "";
let base = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
const made = { customers: [] as string[], leads: [] as string[], bookings: [] as string[], optOuts: [] as string[], statuses: [] as string[] };
let auditBefore = 0;

before(async () => {
  accountId = (await getDefaultAccount()).id;
  for (const [i, name] of ["New", "Booked"].entries()) {
    if ((await prisma.leadStatus.count({ where: { accountId, name } })) === 0) made.statuses.push((await prisma.leadStatus.create({ data: { accountId, name, position: i } })).id);
  }
  made.customers.push((await prisma.customer.create({ data: { accountId, name: `${ZZ} Booked Person`, email: "zz-m1-booked@example.test", phone: "8605550211", passwordHash: "x" } })).id);
  const policy = (await prisma.policyVersion.findFirst({ where: { accountId }, orderBy: { version: "desc" } })) ?? (await prisma.policyVersion.create({ data: { accountId, version: 1, text: `${ZZ} policy` } }));
  const booking = (data: { customerName: string; email: string; phone: string; eventDate: Date; status: string; occasion?: string; origin?: string }) =>
    prisma.$transaction(async (tx) => {
      const b = await tx.booking.create({ data: { accountId, ...data } });
      await tx.agreement.create({ data: { accountId, bookingId: b.id, policyVersionId: policy.id, checkboxChecked: true } });
      made.bookings.push(b.id);
    });
  await booking({ customerName: `${ZZ} Booked Person`, email: "ZZ-M1-Booked@example.test", phone: "8605550211", eventDate: at("2027-05-01"), status: "Signed", occasion: "Wedding", origin: "storefront" });
  await booking({ customerName: `${ZZ} Stopped`, email: "zz-m1-stopped@example.test", phone: "8605550222", eventDate: at("2027-05-02"), status: "Held" });
  made.optOuts.push((await prisma.smsOptOut.create({ data: { accountId, phone: "+18605550222", source: "staff" } })).id);
  made.leads.push((await prisma.lead.create({ data: { accountId, status: "New", source: "website", customerName: `${ZZ} Lead Person`, contact: "zz-m1-lead@example.test · 8605550233", occasion: "Birthday" } })).id);
  made.leads.push((await prisma.lead.create({ data: { accountId, status: "New", source: "manual", customerName: `${ZZ} Phone Only`, contact: "860-555-0244" } })).id);
  auditBefore = await prisma.adminAudit.count({ where: { accountId, action: "downloaded the contact list" } });

  const app = express();
  // The role comes from a test header, standing in for the session.
  app.use("/api/contacts", (req, res, next) => {
    const role = req.get("x-test-role") === "Owner" ? "Owner" : "Staff";
    res.locals.user = { id: `zz-${role}`, name: `ZZ ${role}`, role };
    runAsActor({ id: `zz-${role}`, name: `ZZ ${role}`, role }, () => next());
  }, contactsRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  const counts = {
    audit: (await prisma.adminAudit.deleteMany({ where: { accountId, userName: { startsWith: "ZZ " } } })).count,
    optOuts: (await prisma.smsOptOut.deleteMany({ where: { id: { in: made.optOuts } } })).count,
    bookings: (await prisma.booking.deleteMany({ where: { id: { in: made.bookings } } })).count,
    leads: (await prisma.lead.deleteMany({ where: { id: { in: made.leads } } })).count,
    customers: (await prisma.customer.deleteMany({ where: { id: { in: made.customers } } })).count,
    statuses: (await prisma.leadStatus.deleteMany({ where: { id: { in: made.statuses } } }).catch(() => ({ count: -1 }))).count,
  };
  console.log("# cleanup", JSON.stringify(counts), "remaining", await prisma.booking.count({ where: { customerName: { startsWith: ZZ } } }));
  await prisma.$disconnect();
});

const get = (path: string, role: "Owner" | "Staff") => fetch(`${base}${path}`, { headers: { "x-test-role": role } });
const mine = (csv: string) => csv.trimEnd().split("\n").filter((l) => l.startsWith("zz-m1-"));

test("staff are refused the counts and the file, and nothing is logged", async () => {
  for (const path of ["/api/contacts/summary", "/api/contacts/export.csv", "/api/contacts/export.csv?filter=booked"]) {
    const r = await get(path, "Staff");
    assert.equal(r.status, 403, path);
    assert.deepEqual(await r.json(), { error: "Only owners can change this." });
  }
  assert.equal(await prisma.adminAudit.count({ where: { accountId, action: "downloaded the contact list" } }), auditBefore);
});

test("an owner's file: the header row, one row per email, opted-out and no-email people left out and counted", async () => {
  const s = (await (await get("/api/contacts/summary?filter=all", "Owner")).json()) as { contacts: number; leftOut: { noEmail: number; optedOut: number }; sentence: string };
  const r = await get("/api/contacts/export.csv", "Owner");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="go-contacts-all-\d{4}-\d\d-\d\d\.csv"/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const csv = await r.text();
  assert.equal(csv.split("\n")[0], "Email Address,First Name,Last Name,Phone Number,Source,Status,Occasion,Last event date,Created");
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(mine(csv), [`zz-m1-booked@example.test,${ZZ},Booked Person,8605550211,Store,Booked,Wedding,2027-05-01,${today}`, `zz-m1-lead@example.test,${ZZ},Lead Person,8605550233,Website,New,Birthday,,${today}`]);
  assert.ok(!csv.includes("zz-m1-stopped"), "opted out of texts");
  assert.ok(!csv.includes("8605550244"), "no email");
  assert.equal(csv.trimEnd().split("\n").length - 1, s.contacts, "the count on the screen is the count in the file");
  assert.ok(s.leftOut.noEmail >= 1 && s.leftOut.optedOut >= 1);
  assert.equal(r.headers.get("x-contacts-left-out-opted-out"), String(s.leftOut.optedOut));
  assert.match(s.sentence, /^Left out: \d+ (person|people) with no email, \d+ (person|people) who opted out\.$/);
});

test("the filters, and a filter that is not one is refused", async () => {
  const booked = await (await get("/api/contacts/export.csv?filter=booked", "Owner")).text();
  assert.deepEqual(mine(booked).map((l) => l.split(",")[0]), ["zz-m1-booked@example.test"]);
  const leads = await (await get("/api/contacts/export.csv?filter=leads", "Owner")).text();
  assert.deepEqual(mine(leads).map((l) => l.split(",")[0]), ["zz-m1-lead@example.test"]);
  const bad = await get("/api/contacts/export.csv?filter=everyone", "Owner");
  assert.equal(bad.status, 400);
});

test("each download is in the activity history with who, when and what; reading the counts is not", async () => {
  const rows = await prisma.adminAudit.findMany({ where: { accountId, action: "downloaded the contact list", userName: "ZZ Owner" }, orderBy: { createdAt: "asc" } });
  assert.equal(rows.length, 3, "three files were downloaded above; the refused ones and the summary wrote nothing");
  assert.deepEqual(rows.map((r) => r.detail?.split(":")[0]), ["All", "Booked customers only", "Leads not booked"]);
  assert.match(rows[0].detail ?? "", /^All: \d+ contacts?\. Left out: \d+ (person|people) with no email, \d+ (person|people) who opted out\.$/);
  assert.equal(rows[0].userId, "zz-Owner");
  assert.ok(Date.now() - rows[0].createdAt.getTime() < 60_000);
  assert.ok(!rows.some((r) => /@|\d{10}/.test(r.detail ?? "")), "no email or phone in the history");
});
