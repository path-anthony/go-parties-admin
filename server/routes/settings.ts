import { actorFields } from "../actor.js";
import { ZIP_PATTERN } from "../deliveryAreaRules.js";
import { stripControlKeepNewlines } from "../sanitize.js";
import { Router } from "express";
import { OWNER_ONLY_MESSAGE, requireOwner } from "../auth.js";
import type { AdminUser } from "../../src/generated/prisma/client.js";
import { audit } from "../users.js";
import { getDefaultAccount } from "../account.js";
import { prisma } from "../db.js";
import { MAX_POLICY_LENGTH, currentPolicy, listPolicyVersions, publicPolicy, savePolicy, fillPolicyText, hardcodedInPolicy, suggestPolicyDraft } from "../policy.js";
import { availabilityLimiter } from "../rateLimit.js";
import { MAX_NOTICE_HOURS, MAX_PHONE_LENGTH, getSettings } from "../settings.js";
import { canonicalOccasion } from "../../src/lib/occasions.js";
import { listTermsVersions, saveServiceRows, saveTerms, serviceRows, validateServiceRows, validateTerms } from "../contract/goTerms.js";
import { INVALID, normalizePhotoUrl, normalizeText } from "../validate.js";

const MAX_THRESHOLD = 10_000_000;
const MAX_CANCELLATION_DAYS = 365;

// Public, no session: the storefront reads the booking rules from here.
// Mounted on /api/settings ahead of the gated router and defining only
// /public, so everything else stays behind the admin session. The
// response is built field by field: internal switches never appear in it.
export const publicSettingsRouter = Router();

publicSettingsRouter.get("/public", availabilityLimiter, async (_req, res) => {
  const account = await getDefaultAccount();
  const [settings, policy] = await Promise.all([getSettings(account.id), currentPolicy(account.id)]);
  // Only what the storefront renders: the rush warning, the day-of phone,
  // the policy and the numbers its text may merge. The review threshold and
  // the review occasion list are staff rules enforced on the server; a
  // customer has no use for them and no reason to learn where the line is.
  res.json({
    minBookingNoticeHours: settings.minBookingNoticeHours,
    rushContactPhone: settings.rushContactPhone,
    depositPercentage: settings.depositPercentage,
    cancellationWindowDays: settings.cancellationWindowDays,
    // Block T1: the number to call or text about a booking (the contract's
    // phone) and the reschedule fee the portal quotes.
    companyPhone: settings.contractPhone,
    rescheduleFeePercent: settings.rescheduleFeePercent,
    // Block A5: when the balance is due (the contract's number) and whether
    // a hold needs an account, so the storefront can ask before the hold.
    balanceDueDays: settings.balanceDueDays,
    requireCustomerAccount: settings.requireCustomerAccount,
    // Block F2: business days in which staff contact a customer whose order
    // went to review.
    requestResponseDays: settings.requestResponseDays,
    // Block FIX1: the retainer percent under its plain name, what checkout
    // collects for a small rental, and the most items one booking may have.
    // The store reads these and never types a percent or a day count itself.
    retainerPercent: settings.depositPercentage,
    smallRentalCollects: settings.tier1Collect === "full" ? "full" : "retainer",
    maxItemsPerBooking: settings.maxItemsPerBooking,
    // The policy as published, with its {{tokens}}, and the same wording with
    // the numbers already filled from Settings: show policyFilled.
    policy: publicPolicy(policy),
    policyFilled: policy.text.trim() === "" ? null : fillPolicyText(policy.text, settings),
  });
});

const router = Router();

router.get("/", async (_req, res) => {
  const account = await getDefaultAccount();
  res.json(await getSettings(account.id));
});

// Which fields the Notifications page edits; Staff may change those.
// Everything else here belongs to Business, Booking rules or Contract and policy,
// which only an Owner can change.
const STAFF_FIELDS = new Set(["staffNotifyPhone", "staffNotifyEmail", "balanceReminderWindowDays", "digestEmail", "digestEnabled"]);

router.patch("/", async (req, res) => {
  const body = req.body ?? {};
  const user = res.locals.user as AdminUser;
  const ownerFields = Object.keys(body).filter((k) => !STAFF_FIELDS.has(k));
  if (user.role !== "Owner" && ownerFields.length > 0) return res.status(403).json({ error: OWNER_ONLY_MESSAGE });
  const data: {
    minBookingNoticeHours?: number;
    rushContactPhone?: string | null;
    fullReviewThreshold?: number;
    reviewOccasions?: string[];
    depositPercentage?: number;
    cancellationWindowDays?: number;
    requireAgreementCheckbox?: boolean;
    staffNotifyPhone?: string | null;
    staffNotifyEmail?: string | null;
    balanceReminderWindowDays?: number;
    authorizedSignerName?: string | null;
    authorizedSignerTitle?: string | null;
    aiDailyCap?: number;
    directBookingDailyCap?: number;
    requireBotCheck?: boolean;
    holdReleaseDays?: number;
    contractCompanyName?: string;
    contractAddressLine?: string;
    contractPhone?: string;
    contractEmail?: string;
    contractWebsite?: string;
    contractFooterLine?: string;
    contractLogo?: string | null;
    balanceDueDays?: number;
    rescheduleFeePercent?: number;
    outsidePlannerChargePercent?: number;
    returnedCheckFee?: number;
    signAndPayWindowDays?: number;
    useGoContract?: boolean;
    contractRequiredOver?: number;
    contractRequiredForCrewed?: boolean;
    contractHoldReleaseDays?: number;
    tier1Collect?: string;
    saveCardForBalance?: boolean;
    digestEmail?: string;
    digestEnabled?: boolean;
    requireCustomerAccount?: boolean;
    reviewAmountKids?: number;
    reviewAmountAdult?: number;
    reviewAmountWedding?: number;
    reviewAmountCorporate?: number;
    reviewAmountDefault?: number;
    requestResponseDays?: number;
    retainerReminderDay1?: number;
    retainerReminderDay2?: number;
    retainerReminderDay3?: number;
    holdReminderEmails?: boolean;
    payLinksOpenStorefront?: boolean;
    maxItemsPerBooking?: number;
    deliveryRadiusMiles?: number;
    deliveryCenterZip?: string;
    deliveryCenterForZip?: null;
    deliveryOutsideMessage?: string;
  } = {};

  if ("minBookingNoticeHours" in body) {
    const hours = body.minBookingNoticeHours;
    if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 0 || hours > MAX_NOTICE_HOURS) {
      return res.status(400).json({ error: `minBookingNoticeHours must be a whole number of hours from 0 to ${MAX_NOTICE_HOURS} (0 turns rush flagging off)` });
    }
    data.minBookingNoticeHours = hours;
  }
  if ("rushContactPhone" in body) {
    const phone = body.rushContactPhone === null ? null : typeof body.rushContactPhone === "string" ? normalizeText(body.rushContactPhone) : undefined;
    if (phone === undefined || (phone !== null && phone.length > MAX_PHONE_LENGTH)) {
      return res.status(400).json({ error: `rushContactPhone must be text up to ${MAX_PHONE_LENGTH} characters, or blank` });
    }
    data.rushContactPhone = phone;
  }
  if ("fullReviewThreshold" in body) {
    const amount = body.fullReviewThreshold;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > MAX_THRESHOLD) {
      return res.status(400).json({ error: `fullReviewThreshold must be a dollar amount from 0 to ${MAX_THRESHOLD}` });
    }
    data.fullReviewThreshold = Math.round(amount * 100) / 100;
  }
  if ("reviewOccasions" in body) {
    const list = body.reviewOccasions;
    if (!Array.isArray(list) || !list.every((o): o is string => typeof o === "string")) {
      return res.status(400).json({ error: "reviewOccasions must be a list of occasions" });
    }
    const canonical = list.map((o) => canonicalOccasion(o));
    const unknown = list.filter((_, i) => canonical[i] === null);
    if (unknown.length > 0) {
      return res.status(400).json({ error: `unknown occasion${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. Pick from the list in Settings.` });
    }
    data.reviewOccasions = [...new Set(canonical as string[])];
  }
  // Block F2: the review amount per occasion group, and the default.
  for (const key of ["reviewAmountKids", "reviewAmountAdult", "reviewAmountWedding", "reviewAmountCorporate", "reviewAmountDefault"] as const) {
    if (key in body) {
      const amount = body[key];
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > MAX_THRESHOLD) {
        return res.status(400).json({ error: `The review amount must be a dollar amount from 0 to ${MAX_THRESHOLD}` });
      }
      data[key] = Math.round(amount * 100) / 100;
    }
  }
  if ("requestResponseDays" in body) {
    const days = body.requestResponseDays;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) {
      return res.status(400).json({ error: "The number of business days must be a whole number from 1 to 30" });
    }
    data.requestResponseDays = days;
  }
  for (const key of ["retainerReminderDay1", "retainerReminderDay2", "retainerReminderDay3"] as const) {
    if (key in body) {
      const days = body[key];
      if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 60) {
        return res.status(400).json({ error: "A retainer reminder day must be a whole number from 0 to 60 (0 switches that reminder off)" });
      }
      data[key] = days;
    }
  }
  if ("depositPercentage" in body) {
    const pct = body.depositPercentage;
    if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 100) {
      return res.status(400).json({ error: "The retainer percentage must be a number from 0 to 100" });
    }
    data.depositPercentage = Math.round(pct * 100) / 100;
  }
  if ("cancellationWindowDays" in body) {
    const days = body.cancellationWindowDays;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > MAX_CANCELLATION_DAYS) {
      return res.status(400).json({ error: `cancellationWindowDays must be a whole number of days from 0 to ${MAX_CANCELLATION_DAYS}` });
    }
    data.cancellationWindowDays = days;
  }
  for (const field of ["staffNotifyPhone", "staffNotifyEmail"] as const) {
    if (field in body) {
      const v = body[field] === null ? null : typeof body[field] === "string" ? normalizeText(body[field]) : undefined;
      if (v === undefined || (v !== null && v.length > 200)) {
        return res.status(400).json({ error: `${field} must be text up to 200 characters, or blank` });
      }
      if (field === "staffNotifyEmail" && v !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) {
        return res.status(400).json({ error: "staffNotifyEmail must be an email address" });
      }
      data[field] = v;
    }
  }
  for (const field of ["authorizedSignerName", "authorizedSignerTitle"] as const) {
    if (field in body) {
      const v = body[field] === null ? null : typeof body[field] === "string" ? normalizeText(body[field]) : undefined;
      if (v === undefined || (v !== null && v.length > 120)) {
        return res.status(400).json({ error: `${field} must be text up to 120 characters, or blank` });
      }
      data[field] = v;
    }
  }
  if ("balanceReminderWindowDays" in body) {
    const days = body.balanceReminderWindowDays;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 120) {
      return res.status(400).json({ error: "balanceReminderWindowDays must be a whole number of days from 0 to 120" });
    }
    data.balanceReminderWindowDays = days;
  }
  for (const [field, max] of [["aiDailyCap", 100000], ["directBookingDailyCap", 10000], ["holdReleaseDays", 365]] as const) {
    if (field in body) {
      const n = body[field];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max) {
        return res.status(400).json({ error: `${field} must be a whole number from 0 to ${max}` });
      }
      data[field] = n;
    }
  }
  // The GO contract's company details: text as it should print. Required,
  // so a blank never reaches a contract.
  for (const [field, max] of [["contractCompanyName", 120], ["contractAddressLine", 200], ["contractPhone", 60], ["contractEmail", 120], ["contractWebsite", 120], ["contractFooterLine", 300]] as const) {
    if (field in body) {
      const v = typeof body[field] === "string" ? normalizeText(body[field]) : null;
      if (!v || v.length > max) return res.status(400).json({ error: `${field} is required, up to ${max} characters` });
      data[field] = v;
    }
  }
  if ("contractLogo" in body) {
    if (body.contractLogo === null) data.contractLogo = null;
    else {
      const logo = normalizePhotoUrl(body.contractLogo);
      if (logo === INVALID || logo === null || !logo.startsWith("data:image/") || logo.length > 2_000_000) {
        return res.status(400).json({ error: "The logo must be an uploaded png, jpeg, gif or webp image" });
      }
      data.contractLogo = logo;
    }
  }
  for (const [field, max] of [["balanceDueDays", 365], ["signAndPayWindowDays", 365]] as const) {
    if (field in body) {
      const n = body[field];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max) return res.status(400).json({ error: `${field} must be a whole number of days from 0 to ${max}` });
      data[field] = n;
    }
  }
  for (const [field, max] of [["rescheduleFeePercent", 100], ["outsidePlannerChargePercent", 100], ["returnedCheckFee", 100000]] as const) {
    if (field in body) {
      const n = body[field];
      if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > max) return res.status(400).json({ error: `${field} must be a number from 0 to ${max}` });
      data[field] = Math.round(n * 100) / 100;
    }
  }
  if ("useGoContract" in body) {
    if (typeof body.useGoContract !== "boolean") return res.status(400).json({ error: "useGoContract must be true or false" });
    data.useGoContract = body.useGoContract;
  }
  // Block T1: the tier rules and what checkout collects.
  if ("contractRequiredOver" in body) {
    const n = body.contractRequiredOver;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_THRESHOLD) return res.status(400).json({ error: `contractRequiredOver must be a dollar amount from 0 to ${MAX_THRESHOLD}` });
    data.contractRequiredOver = Math.round(n * 100) / 100;
  }
  for (const field of ["contractRequiredForCrewed", "saveCardForBalance", "requireCustomerAccount"] as const) {
    if (field in body) {
      if (typeof body[field] !== "boolean") return res.status(400).json({ error: `${field} must be true or false` });
      data[field] = body[field];
    }
  }
  if ("contractHoldReleaseDays" in body) {
    const n = body.contractHoldReleaseDays;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 365) return res.status(400).json({ error: "contractHoldReleaseDays must be a whole number of days from 0 to 365" });
    data.contractHoldReleaseDays = n;
  }
  if ("tier1Collect" in body) {
    if (body.tier1Collect !== "retainer" && body.tier1Collect !== "full") return res.status(400).json({ error: "tier1Collect must be retainer or full" });
    data.tier1Collect = body.tier1Collect;
  }
  // Block FIX1: the most items in one hold or price check.
  if ("maxItemsPerBooking" in body) {
    const n = body.maxItemsPerBooking;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 50) return res.status(400).json({ error: "maxItemsPerBooking must be a whole number from 1 to 50" });
    data.maxItemsPerBooking = n;
  }
  // Block LAUNCH1: the delivery area.
  if ("deliveryRadiusMiles" in body) {
    const n = body.deliveryRadiusMiles;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 500) return res.status(400).json({ error: "The delivery radius must be a whole number of miles from 1 to 500" });
    data.deliveryRadiusMiles = n;
  }
  if ("deliveryCenterZip" in body) {
    const zip = typeof body.deliveryCenterZip === "string" ? body.deliveryCenterZip.trim() : "";
    if (!ZIP_PATTERN.test(zip)) return res.status(400).json({ error: "The ZIP must be 5 digits, like 06032" });
    data.deliveryCenterZip = zip;
    // A new ZIP's center is looked up again on the next check.
    data.deliveryCenterForZip = null;
  }
  if ("deliveryOutsideMessage" in body) {
    const text = typeof body.deliveryOutsideMessage === "string" ? stripControlKeepNewlines(body.deliveryOutsideMessage).trim() : "";
    if (text === "" || text.length > 600) return res.status(400).json({ error: "The outside area message must be text up to 600 characters" });
    data.deliveryOutsideMessage = text;
  }
  for (const key of ["holdReminderEmails", "payLinksOpenStorefront"] as const) {
    if (key in body) {
      if (typeof body[key] !== "boolean") return res.status(400).json({ error: `${key} must be true or false` });
      data[key] = body[key];
    }
  }
  if ("requireBotCheck" in body) {
    if (typeof body.requireBotCheck !== "boolean") return res.status(400).json({ error: "requireBotCheck must be true or false" });
    data.requireBotCheck = body.requireBotCheck;
  }
  if ("requireAgreementCheckbox" in body) {
    if (typeof body.requireAgreementCheckbox !== "boolean") {
      return res.status(400).json({ error: "requireAgreementCheckbox must be true or false" });
    }
    data.requireAgreementCheckbox = body.requireAgreementCheckbox;
  }
  if ("digestEmail" in body) {
    const email = typeof body.digestEmail === "string" ? body.digestEmail.trim() : "";
    if (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "digestEmail must be an email address" });
    data.digestEmail = email;
  }
  if ("digestEnabled" in body) {
    if (typeof body.digestEnabled !== "boolean") return res.status(400).json({ error: "digestEnabled must be true or false" });
    data.digestEnabled = body.digestEnabled;
  }
  if (Object.keys(data).length === 0) {
    return res.status(400).json({ error: "no editable fields provided" });
  }

  const account = await getDefaultAccount();
  await prisma.account.update({ where: { id: account.id }, data });
  // Who changed which settings (values stay out of the audit line: the
  // contract logo is a data URL and the phones are personal).
  if (Object.keys(data).length > 0) await audit("settings changed", Object.keys(data).join(", "));
  res.json(await getSettings(account.id));
});

// The policy text and every version of it, newest first, with how many
// agreements point at each.
router.get("/policy", async (_req, res) => {
  const account = await getDefaultAccount();
  const [versions, settings, draftRow] = await Promise.all([listPolicyVersions(account.id), getSettings(account.id), prisma.account.findUniqueOrThrow({ where: { id: account.id }, select: { policyDraftText: true, policyDraftAt: true, policyDraftByName: true } })]);
  const current = versions[0];
  // Block FIX1: what customers read today (numbers from Settings), what in
  // the live wording is still typed in rather than taken from Settings, a
  // suggested update, and the draft, if one is saved. Nothing here changes
  // the live version.
  const suggested = current.text.trim() === "" ? null : suggestPolicyDraft(current.text, settings);
  res.json({
    current: { id: current.id, version: current.version, text: current.text, createdAt: current.createdAt },
    versions: versions.map((v) => ({ id: v.id, version: v.version, text: v.text, createdAt: v.createdAt, agreements: v._count.agreements })),
    asCustomersSeeIt: fillPolicyText(current.text, settings),
    hardcoded: hardcodedInPolicy(current.text),
    suggested: suggested && suggested !== current.text ? suggested : null,
    draft: draftRow.policyDraftText === null ? null : { text: draftRow.policyDraftText, savedAt: draftRow.policyDraftAt, savedBy: draftRow.policyDraftByName, asCustomersSeeIt: fillPolicyText(draftRow.policyDraftText, settings), hardcoded: hardcodedInPolicy(draftRow.policyDraftText) },
  });
});

// Block FIX1. A draft of the next version. Saving a draft changes nothing a
// customer sees. Making it live is its own step, by an Owner, and saves it as
// the next version the usual way.
router.put("/policy/draft", requireOwner, async (req, res) => {
  const text = (req.body ?? {}).text;
  if (typeof text !== "string" || text.trim() === "" || text.length > MAX_POLICY_LENGTH) return res.status(400).json({ error: `text is required, up to ${MAX_POLICY_LENGTH} characters` });
  const account = await getDefaultAccount();
  await prisma.account.update({ where: { id: account.id }, data: { policyDraftText: text, policyDraftAt: new Date(), policyDraftByName: actorFields().userName ?? "staff" } });
  await audit("policy draft saved", `${text.length} characters`);
  res.json({ saved: true });
});

router.delete("/policy/draft", requireOwner, async (_req, res) => {
  const account = await getDefaultAccount();
  await prisma.account.update({ where: { id: account.id }, data: { policyDraftText: null, policyDraftAt: null, policyDraftByName: null } });
  await audit("policy draft discarded", "");
  res.json({ discarded: true });
});

router.post("/policy/draft/activate", requireOwner, async (_req, res) => {
  const account = await getDefaultAccount();
  const row = await prisma.account.findUniqueOrThrow({ where: { id: account.id }, select: { policyDraftText: true } });
  if (row.policyDraftText === null) return res.status(409).json({ error: "There is no draft to make live." });
  const { created, policy } = await savePolicy(account.id, row.policyDraftText);
  await prisma.account.update({ where: { id: account.id }, data: { policyDraftText: null, policyDraftAt: null, policyDraftByName: null } });
  await audit("policy draft made live", `version ${policy.version}`);
  res.json({ created, version: { id: policy.id, version: policy.version, text: policy.text, createdAt: policy.createdAt } });
});

// Saving adds a version; it never edits or removes an earlier one.
router.post("/policy", requireOwner, async (req, res) => {
  const text = (req.body ?? {}).text;
  if (typeof text !== "string" || text.length > MAX_POLICY_LENGTH) {
    return res.status(400).json({ error: `text is required, up to ${MAX_POLICY_LENGTH} characters` });
  }
  const account = await getDefaultAccount();
  try {
    const { created, policy } = await savePolicy(account.id, text);
    if (created) await audit("policy saved", `version ${policy.version}`);
    res.status(created ? 201 : 200).json({ created, version: { id: policy.id, version: policy.version, text: policy.text, createdAt: policy.createdAt } });
  } catch (err) {
    if ((err as { code?: unknown }).code === "P2002") {
      return res.status(409).json({ error: "The policy was just saved by someone else. Reload and try again." });
    }
    throw err;
  }
});

// ---- the GO contract's wording and service rows ----------------------------------

// Every version, newest first, with how many agreements pin each.
router.get("/contract-terms", async (_req, res) => {
  const account = await getDefaultAccount();
  const versions = await listTermsVersions(account.id);
  res.json({ current: versions[0], versions });
});

// Saving adds a version; it never edits or removes an earlier one.
router.post("/contract-terms", requireOwner, async (req, res) => {
  const content = validateTerms((req.body ?? {}).content);
  if (typeof content === "string") return res.status(400).json({ error: content });
  const account = await getDefaultAccount();
  try {
    const { created, version } = await saveTerms(account.id, content);
    if (created) await audit("contract terms saved", `version ${version.version}`);
    res.status(created ? 201 : 200).json({ created, version });
  } catch (err) {
    if ((err as { code?: unknown }).code === "P2002") return res.status(409).json({ error: "The terms were just saved by someone else. Reload and try again." });
    throw err;
  }
});

router.get("/contract-services", async (_req, res) => {
  const account = await getDefaultAccount();
  res.json({ rows: await serviceRows(account.id) });
});

// Replaces the list. Rows keep their ids when sent back, so bookings' per-row
// overrides stay attached.
router.put("/contract-services", requireOwner, async (req, res) => {
  const rows = validateServiceRows((req.body ?? {}).rows);
  if (typeof rows === "string") return res.status(400).json({ error: rows });
  const account = await getDefaultAccount();
  const saved = await saveServiceRows(account.id, rows);
  await audit("contract service rows saved", `${saved.length} rows`);
  res.json({ rows: saved });
});

export default router;
