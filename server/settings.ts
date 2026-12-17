import { prisma } from "./db.js";
import type { ReviewRules } from "./review.js";
import { BUSINESS_TIME_ZONE, todayEastern } from "./validate.js";

// Account-wide settings that the rest of the server reads. Today: the
// minimum booking notice and the rush contact phone.

export const DEFAULT_MIN_NOTICE_HOURS = 72;
export const MAX_NOTICE_HOURS = 24 * 365;
export const MAX_PHONE_LENGTH = 40;

export async function getSettings(accountId: string) {
  const account = await prisma.account.findUniqueOrThrow({
    where: { id: accountId },
    select: {
      minBookingNoticeHours: true,
      rushContactPhone: true,
      fullReviewThreshold: true,
      reviewOccasions: true,
      depositPercentage: true,
      cancellationWindowDays: true,
      requireAgreementCheckbox: true,
      staffNotifyPhone: true,
      staffNotifyEmail: true,
      balanceReminderWindowDays: true,
      authorizedSignerName: true,
      authorizedSignerTitle: true,
      aiDailyCap: true,
      directBookingDailyCap: true,
      requireBotCheck: true,
      holdReleaseDays: true,
      contractCompanyName: true,
      contractAddressLine: true,
      contractPhone: true,
      contractEmail: true,
      contractWebsite: true,
      contractFooterLine: true,
      contractLogo: true,
      balanceDueDays: true,
      rescheduleFeePercent: true,
      outsidePlannerChargePercent: true,
      returnedCheckFee: true,
      signAndPayWindowDays: true,
      useGoContract: true,
      contractRequiredOver: true,
      contractRequiredForCrewed: true,
      contractHoldReleaseDays: true,
      tier1Collect: true,
      saveCardForBalance: true,
      digestEmail: true,
      digestEnabled: true,
      requireCustomerAccount: true,
      reviewAmountKids: true,
      reviewAmountAdult: true,
      reviewAmountWedding: true,
      reviewAmountCorporate: true,
      reviewAmountDefault: true,
      requestResponseDays: true,
      retainerReminderDay1: true,
      retainerReminderDay2: true,
      retainerReminderDay3: true,
      holdReminderEmails: true,
      payLinksOpenStorefront: true,
      maxItemsPerBooking: true,
      deliveryRadiusMiles: true,
      deliveryCenterZip: true,
      deliveryOutsideMessage: true,
    },
  });
  return {
    minBookingNoticeHours: account.minBookingNoticeHours,
    rushContactPhone: account.rushContactPhone,
    fullReviewThreshold: Number(account.fullReviewThreshold),
    reviewOccasions: account.reviewOccasions,
    depositPercentage: Number(account.depositPercentage),
    cancellationWindowDays: account.cancellationWindowDays,
    requireAgreementCheckbox: account.requireAgreementCheckbox,
    staffNotifyPhone: account.staffNotifyPhone,
    staffNotifyEmail: account.staffNotifyEmail,
    balanceReminderWindowDays: account.balanceReminderWindowDays,
    authorizedSignerName: account.authorizedSignerName,
    authorizedSignerTitle: account.authorizedSignerTitle,
    aiDailyCap: account.aiDailyCap,
    directBookingDailyCap: account.directBookingDailyCap,
    requireBotCheck: account.requireBotCheck,
    holdReleaseDays: account.holdReleaseDays,
    contractCompanyName: account.contractCompanyName,
    contractAddressLine: account.contractAddressLine,
    contractPhone: account.contractPhone,
    contractEmail: account.contractEmail,
    contractWebsite: account.contractWebsite,
    contractFooterLine: account.contractFooterLine,
    // Whether a logo was uploaded; the bytes stay out of the settings reply.
    contractLogoSet: account.contractLogo !== null,
    balanceDueDays: account.balanceDueDays,
    rescheduleFeePercent: Number(account.rescheduleFeePercent),
    outsidePlannerChargePercent: Number(account.outsidePlannerChargePercent),
    returnedCheckFee: Number(account.returnedCheckFee),
    signAndPayWindowDays: account.signAndPayWindowDays,
    useGoContract: account.useGoContract,
    // Block T1: the tier rules and what checkout collects.
    contractRequiredOver: Number(account.contractRequiredOver),
    contractRequiredForCrewed: account.contractRequiredForCrewed,
    contractHoldReleaseDays: account.contractHoldReleaseDays,
    tier1Collect: account.tier1Collect,
    saveCardForBalance: account.saveCardForBalance,
    // Block A10: the morning digest of unread notifications.
    digestEmail: account.digestEmail,
    digestEnabled: account.digestEnabled,
    // Block A5: whether a storefront hold needs a signed-in customer.
    requireCustomerAccount: account.requireCustomerAccount,
    // Block F2: review by amount, per occasion group, and the promise to
    // customers whose order is in review.
    reviewAmountKids: Number(account.reviewAmountKids),
    reviewAmountAdult: Number(account.reviewAmountAdult),
    reviewAmountWedding: Number(account.reviewAmountWedding),
    reviewAmountCorporate: Number(account.reviewAmountCorporate),
    reviewAmountDefault: Number(account.reviewAmountDefault),
    requestResponseDays: account.requestResponseDays,
    // Block F1: days after the retainer was first asked for; 0 is off.
    retainerReminderDay1: account.retainerReminderDay1,
    retainerReminderDay2: account.retainerReminderDay2,
    retainerReminderDay3: account.retainerReminderDay3,
    // Block F3a.
    holdReminderEmails: account.holdReminderEmails,
    payLinksOpenStorefront: account.payLinksOpenStorefront,
    // Block FIX1: the most items one hold or price check may carry.
    maxItemsPerBooking: account.maxItemsPerBooking,
    // Block LAUNCH1: the delivery area.
    deliveryRadiusMiles: account.deliveryRadiusMiles,
    deliveryCenterZip: account.deliveryCenterZip,
    deliveryOutsideMessage: account.deliveryOutsideMessage,
  };
}

// Whole hours from now until the event day starts, both read on the
// Eastern wall clock (an event date has no time of day; its first moment
// is midnight Eastern). Negative once the day has begun.
export function hoursUntilEvent(dateText: string, now: Date = new Date()): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: BUSINESS_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  const nowWall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const [y, m, d] = dateText.split("-").map(Number);
  return (Date.UTC(y, m - 1, d) - nowWall) / 3_600_000;
}

// A booking is rush when its event day starts less than minHours from
// now. Zero turns the rule off. A date before today (an admin entering
// history) is never rush; the flag is about bookings still to happen.
export function isRush(dateText: string, minHours: number, now: Date = new Date()): boolean {
  if (minHours <= 0) return false;
  if (dateText < todayEastern(now)) return false;
  return hoursUntilEvent(dateText, now) < minHours;
}

export async function rushFor(accountId: string, date: Date): Promise<boolean> {
  const { minBookingNoticeHours } = await getSettings(accountId);
  return isRush(date.toISOString().slice(0, 10), minBookingNoticeHours);
}

// The review amounts as the rule reads them.
export function reviewRulesOf(s: { reviewAmountKids: number; reviewAmountAdult: number; reviewAmountWedding: number; reviewAmountCorporate: number; reviewAmountDefault: number }): ReviewRules {
  return { kids: s.reviewAmountKids, adult: s.reviewAmountAdult, wedding: s.reviewAmountWedding, corporate: s.reviewAmountCorporate, other: s.reviewAmountDefault };
}
