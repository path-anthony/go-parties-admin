import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { requireAuth, requireOwner } from "./auth.js";
import { redact, safeErr } from "./log.js";
import { markAdmin } from "./ai.js";
import { corsPolicy, customerWriteGuard, securityHeaders } from "./security.js";
import { conciergeLeadLimiter, directBookingLimiter, externalLeadLimiter, recommendLimiter, rememberRefusalReason, tierLimiter } from "./rateLimit.js";
import addonGroupsRouter from "./routes/addonGroups.js";
import authRouter from "./routes/auth.js";
import bookingsRouter from "./routes/bookings.js";
import conciergeLeadsRouter from "./routes/conciergeLeads.js";
import crewRouter from "./routes/crew.js";
import gigsRouter from "./routes/gigs.js";
import customerRouter from "./routes/customer.js";
import bidsRouter from "./routes/bids.js";
import automationAdminRouter from "./routes/automationAdmin.js";
import automationsRouter from "./routes/automations.js";
import { adminContractsRouter, publicContractsRouter } from "./routes/contracts.js";
import customersRouter from "./routes/customers.js";
import integrationsRouter from "./routes/integrations.js";
import messagesRouter from "./routes/messages.js";
import messageTemplatesRouter from "./routes/messageTemplates.js";
import n8nWebhooksRouter from "./routes/n8nWebhooks.js";
import designRequestsRouter from "./routes/designRequests.js";
import directBookingsRouter, { staffBookingRouter } from "./routes/directBookings.js";
import externalLeadsRouter from "./routes/externalLeads.js";
import itemsRouter from "./routes/items.js";
import leadStatusesRouter from "./routes/leadStatuses.js";
import leadsRouter from "./routes/leads.js";
import contactsRouter from "./routes/contacts.js";
import packagesRouter from "./routes/packages.js";
import publicItemsRouter from "./routes/publicItems.js";
import publicPackagesRouter from "./routes/publicPackages.js";
import settingsRouter, { publicSettingsRouter } from "./routes/settings.js";
import notificationsRouter from "./routes/notifications.js";
import { adminWeddingRouter } from "./routes/weddingDetails.js";
import { heroAdminRouter, publicHeroRouter, publicMediaRouter } from "./routes/hero.js";
import tierRouter from "./routes/tier.js";
import { adminPaymentsRouter, publicPaymentsRouter } from "./routes/payments.js";
import { payApiRouter, payPagesRouter } from "./routes/pay.js";
import bookingsListRouter from "./routes/bookingsList.js";
import { bookingMoneyRouter, cancellationRequestsRouter, moneyRouter } from "./routes/money.js";
import { inboxRouter, leadActionsRouter, todayRouter } from "./routes/inbox.js";
import stripeWebhookRouter from "./routes/stripeWebhook.js";
import { availabilityLimiter } from "./rateLimit.js";
import teamRouter from "./routes/team.js";
import skillsRouter from "./routes/skills.js";
import recommendRouter from "./routes/recommend.js";
import unitsRouter from "./routes/units.js";
import { requireWebhookSecret } from "./webhookAuth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "..", "dist");

// Since Block U staff sign in with their own accounts (admin_users). The
// shared ADMIN_PASSWORD is read once, to create the first Owner when the
// table is empty, so it is a warning rather than a stop.
if (!process.env.ADMIN_PASSWORD) {
  console.warn("[startup] ADMIN_PASSWORD is not set. It is only needed to create the first Owner when no admin users exist yet.");
}
// Cookies are signed with their own secret, never the admin password: a
// leaked password must not let anyone forge a customer's session, and
// rotating either value must not depend on the other. Missing means stop,
// not fall back; equal to the password means the separation is fake.
if (!process.env.COOKIE_SECRET) {
  console.error("COOKIE_SECRET is not set. Refusing to start: session cookies need their own signing secret. Set it to a long random string.");
  process.exit(1);
}
if (process.env.COOKIE_SECRET === process.env.ADMIN_PASSWORD) {
  console.error("COOKIE_SECRET must not equal ADMIN_PASSWORD. Refusing to start: a leaked password would forge every session.");
  process.exit(1);
}
if (process.env.COOKIE_SECRET.length < 32) {
  console.warn("[startup] COOKIE_SECRET is shorter than 32 characters; a longer random value is recommended.");
}

const app = express();
// Needed for express-rate-limit (and any other req.ip use) to see the real
// client IP instead of Railway's edge proxy — trust exactly one hop.
app.set("trust proxy", 1);

// Headers first, on every response: CSP, HSTS, nosniff, frame-ancestors none,
// referrer policy. X-Powered-By is removed.
app.disable("x-powered-by");
app.use(securityHeaders);

// CORS and the origin policy apply to the API only (see server/security.ts):
// the storefront's public and customer routes get the credentialed allowlist,
// admin routes get no CORS at all and refuse foreign origins. Static assets
// are never evaluated, so the app can load its own bundle.
app.use("/api", corsPolicy);
// Customer routes act with the customer's cookie: JSON bodies and an allowed
// Origin only for anything that changes state.
app.use("/api/customer", customerWriteGuard);
app.use("/api/bookings/direct", customerWriteGuard);
app.use("/api/bookings/tier", customerWriteGuard);
// Stripe signs the exact bytes it sends: the webhook reads a raw body,
// parsed here before any JSON parser can touch it.
app.use("/api/webhooks/stripe", express.raw({ type: "*/*", limit: "1mb" }));
// Public write routes parse a small body first (body-parser skips a body that
// is already parsed), so a flood of big requests is refused early.
// Block FIX1: the conversation plus the current cart.
// Block LAUNCH2: 30 messages of up to 500 characters, the cart and a signed
// lineup offer (up to 20 ids with reasons) fit comfortably.
app.use("/api/recommend", express.json({ limit: "48kb" }));
app.use("/api/bookings/direct", express.json({ limit: "50kb" }));
app.use("/api/bookings/tier", express.json({ limit: "20kb" }));
// Block FIX1: room for the Ask GO chat the store may send with it.
app.use("/api/leads/concierge", express.json({ limit: "32kb" }));
// Block A11: a whole wedding details form can be saved at once.
app.use("/api/customer/bookings/:id/wedding-details", express.json({ limit: "128kb" }));
app.use("/api/customer", express.json({ limit: "20kb" }));
app.use("/api/contracts", express.json({ limit: "20kb" }));
app.use("/api/bids", express.json({ limit: "20kb" }));
app.use("/api/webhooks/n8n", express.json({ limit: "100kb" }));
app.use("/api/automations", express.json({ limit: "10kb" }));
app.use("/api/auth", express.json({ limit: "10kb" }));
app.use("/api/leads/external", express.json({ limit: "50kb" }));
// Item photos, package photos and the contract logo are stored as
// compressed data URLs (see src/lib/photo.ts), so those three routes can
// carry a few hundred KB. Everything else on the admin side gets a small
// body, parsed here before the session check so an oversized request is
// refused with a 413 before any session work is done.
app.use("/api/items", express.json({ limit: "4mb" }));
app.use("/api/packages", express.json({ limit: "4mb" }));
app.use("/api/settings", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "64kb" }));
// One signing secret for both the admin and the customer cookie; what each
// cookie carries is a session id checked against the sessions table on
// every gated request (see server/sessions.ts).
app.use(cookieParser(process.env.COOKIE_SECRET));

// Everything below requires a session except:
// - /api/auth: you need to reach login while logged out.
// - /api/health: platform health checks.
// - /api/recommend: called by anonymous customers from the public
//   storefront, so it's public by design and rate limited instead of
//   session-gated (each call costs real money).
// - /api/leads/external: n8n posting website leads, authenticated by a
//   shared secret header instead of a cookie (see server/webhookAuth.ts).
//   Mounted before /api/leads so the session gate never sees it.
// - /api/leads/concierge: the storefront logging a "talk to a person"
//   request before sending the customer to Calendly. Public and rate
//   limited like direct booking, mounted ahead of the gate the same way.
// - GET /api/items/:id/availability and POST /api/bookings/direct: the
//   storefront's direct single-item booking, public like /api/recommend and
//   rate limited. Each is mounted ahead of the gated router for its path
//   and defines only its own route, so everything else still hits the gate.
app.use("/api/auth", authRouter);
app.use("/api/items", publicItemsRouter);
app.use("/api/items", requireAuth, itemsRouter);
app.use("/api/leads/external", externalLeadLimiter, requireWebhookSecret, externalLeadsRouter);
app.use("/api/leads/concierge", conciergeLeadLimiter, conciergeLeadsRouter);
// Block F3a: the Leads inbox, the Today view and the actions on one lead.
app.use("/api/inbox", requireAuth, inboxRouter);
app.use("/api/today", requireAuth, todayRouter);
app.use("/api/leads", requireAuth, leadActionsRouter);
app.use("/api/leads", requireAuth, leadsRouter);
app.use("/api/lead-statuses", requireAuth, leadStatusesRouter);
app.use("/api/units", requireAuth, unitsRouter);
app.use("/api/addon-groups", requireAuth, addonGroupsRouter);
app.use("/api/crew", requireAuth, crewRouter);
app.use("/api/skills", requireAuth, skillsRouter);
app.use("/api/customers", requireAuth, customersRouter);
// Block M1: the customer list download. Owners only (the router checks).
app.use("/api/contacts", requireAuth, contactsRouter);
// Contracts: the customer's side is public and reached by an unguessable
// token; the admin's side is behind the session. Messages are the send
// log. The automations and webhooks are n8n calling in, behind the shared
// secret like the lead webhook.
app.use("/api/contracts", publicContractsRouter);
app.use("/api/bids", bidsRouter);
app.use("/api/contract-admin", requireAuth, adminContractsRouter);
app.use("/api/message-templates", requireAuth, messageTemplatesRouter);
app.use("/api/integrations", requireAuth, integrationsRouter);
app.use("/api/messages", requireAuth, messagesRouter);
app.use("/api/automation", requireAuth, automationAdminRouter);
app.use("/api/automations", externalLeadLimiter, requireWebhookSecret, automationsRouter);
app.use("/api/webhooks/n8n", externalLeadLimiter, requireWebhookSecret, n8nWebhooksRouter);
// Stripe calling in: signature-checked inside the router, no session.
app.use("/api/webhooks/stripe", stripeWebhookRouter);
// The storefront's payment status poll: public, by session id, rate limited.
app.use("/api/payments", availabilityLimiter, publicPaymentsRouter);
// Block F1: the pay link. The pages a customer lands on from a text or an
// email (no session, the token is the key), and the same as JSON for a
// storefront screen. Rate limited per address.
app.use("/pay", availabilityLimiter, payPagesRouter);
app.use("/api/pay", availabilityLimiter, payApiRouter);
app.use("/api/cancellation-requests", requireAuth, cancellationRequestsRouter);
app.use("/api/money", requireAuth, moneyRouter);
app.use("/api/design-requests", requireAuth, designRequestsRouter);
app.use("/api/settings", publicSettingsRouter);
app.use("/api/settings", requireAuth, settingsRouter);
app.use("/api/team", requireAuth, requireOwner, teamRouter);
app.use("/api/notifications", requireAuth, notificationsRouter);
app.use("/api/gigs", requireAuth, gigsRouter);
app.use("/api/packages", publicPackagesRouter);
// Block A6: the Home page photos. The public list and the images first;
// everything else on /api/hero is the admin's.
app.use("/api/hero", publicHeroRouter);
app.use("/api/media", publicMediaRouter);
app.use("/api/hero", requireAuth, heroAdminRouter);
app.use("/api/packages", requireAuth, packagesRouter);
// Block FIX1: the limiter reads why a hold was refused (see countsAsHoldAttempt).
app.use("/api/bookings/direct", rememberRefusalReason, directBookingLimiter, directBookingsRouter);
// Which agreement a cart needs: public and read-only, its own limiter (60
// an hour) so pricing a cart never spends the five booking attempts.
app.use("/api/bookings/tier", tierLimiter, tierRouter);
app.use("/api/bookings/staff", requireAuth, staffBookingRouter);
app.use("/api/bookings", requireAuth, bookingsListRouter);
app.use("/api/bookings", requireAuth, adminPaymentsRouter);
app.use("/api/bookings", requireAuth, bookingMoneyRouter);
app.use("/api/bookings", requireAuth, adminWeddingRouter);
app.use("/api/bookings", requireAuth, bookingsRouter);
// Customer accounts: signup and login are public (strictly rate limited
// inside the router), everything else there requires the customer cookie,
// which is a separate session from the admin's (see server/customerAuth.ts).
app.use("/api/customer", customerRouter);
app.use("/api/recommend", markAdmin, recommendLimiter, recommendRouter);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

// Serves the built Vite frontend so this is one deployable process. If
// dist/ hasn't been built yet (e.g. running the server alone in dev,
// frontend served separately by Vite), this is a no-op.
if (existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/.*/, (_req, res) => {
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

const handleError: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof Error && err.message === "Not allowed by CORS") {
    return res.status(403).json({ error: "Not allowed by CORS" });
  }
  const type = (err as { type?: string } | null)?.type;
  if (type === "entity.too.large") return res.status(413).json({ error: "That request is too large." });
  if (type === "entity.parse.failed") return res.status(400).json({ error: "That request could not be read." });
  // The error's kind and a short redacted line, never the object: database
  // errors can carry query values, and bodies carry customer text.
  console.error(`[error] ${req.method} ${redact(req.path)}:`, safeErr(err));
  res.status(500).json({ error: "Internal server error" });
};
app.use(handleError);

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  // Not necessarily localhost — this same log line runs on Railway too.
  console.log(`API server listening on port ${port}`);
});
