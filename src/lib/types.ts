import type { BalancePreference, BookingStage, DisplayStatus } from "./bookingStatus";
import type { ItemSource } from "./itemFields";
import type { GigStatus, OfferStatus, Skill } from "./skills";

// One option inside a group. priceDelta is a serialized Decimal and can be
// zero (a free choice) or negative (a downgrade).
export type Addon = {
  id: string;
  addonGroupId: string;
  name: string;
  priceDelta: string;
  position: number;
  createdAt: string;
};

// One question about an item ("Flavor"). A booking picks at most one of its
// addons; required means the item can't be booked without an answer.
export type AddonGroup = {
  id: string;
  itemId: string;
  name: string;
  required: boolean;
  // Block A3: how many options a customer may pick, and the cap for "many"
  // (null means no limit).
  selectMode: "one" | "many";
  maxSelect: number | null;
  position: number;
  createdAt: string;
  addons: Addon[];
};

// What a booking chose, with the names and price copied at booking time.
export type BookingAddon = {
  id: string;
  // The live rows this choice was made from; null once either is deleted.
  // Only present on a booking's own addons, not on a lead's slim view.
  itemId?: string | null;
  addonId?: string | null;
  itemName: string;
  groupName: string;
  addonName: string;
  priceDelta: string;
  quantity: number;
};

export type Item = {
  id: string;
  accountId: string;
  name: string;
  category: string;
  price: string | null; // serialized Decimal
  priceUnit: string | null;
  // Admin only. Where the item comes from, and whether its price still
  // needs a human look. Neither reaches the storefront.
  source: ItemSource;
  needsPriceReview: boolean;
  notes: string | null;
  // Block A7: customer-facing, up to 240 characters.
  description: string | null;
  // Block Y1: the id of the item's YouTube video, null when it has none.
  youtubeVideoId: string | null;
  // Block LAUNCH1: who the item suits, for Ask GO.
  audience: ItemAudience;
  // Block A8: hidden from the store; still bookable by staff.
  hidden: boolean;
  // Block FIX1: null means the default (off for a per-guest item).
  countsAgainstStock: boolean | null;
  maxPerDay: number | null;
  photoUrl: string | null;
  // The crew skills the item needs to run, any number, independent of
  // whether it has units. Booking it creates one gig per skill.
  skills: Skill[];
  addonGroups: AddonGroup[];
  createdAt: string;
  updatedAt: string;
};

export type NewItem = {
  name: string;
  category: string;
  price: string;
  priceUnit: string;
  source: ItemSource;
  needsPriceReview: boolean;
  notes: string;
  photoUrl: string;
  skills: Skill[];
  // Unit rows created with the item. Ignored (forced to 0) when skills
  // are set, since a service item is covered by crew.
  startingUnits: number;
};

// A skill as Settings manages it, with how many items and crew list it.
export type SkillRow = {
  id: string;
  accountId: string;
  name: string;
  position: number;
  createdAt: string;
  usedByItems: number;
  usedByCrew: number;
};

export type CrewMember = {
  id: string;
  accountId: string;
  name: string;
  phone: string | null;
  email: string | null;
  skills: Skill[];
  active: boolean;
  notes: string | null;
  smsConsent: boolean;
  smsConsentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrewMemberInput = {
  name: string;
  phone: string;
  email: string;
  skills: Skill[];
  active: boolean;
  notes: string;
  smsConsent: boolean;
};

export type GigOffer = {
  id: string;
  gigId: string;
  crewMemberId: string;
  status: OfferStatus;
  createdAt: string;
  updatedAt: string;
  crewMember: { id: string; name: string; phone: string | null; email: string | null; active: boolean; smsConsent: boolean };
  token: string | null;
  bidAmount: number | null;
  bidNote: string | null;
  bidSubmittedAt: string | null;
  declinedAt: string | null;
  deadlineAt: string | null;
  confirmedAt: string | null;
  // What the crew page would show, and whether the bid sits outside the pay range.
  bidState: "open" | "bid_submitted" | "accepted" | "not_selected" | "expired" | "declined";
  rangeFlag: "above range" | "below range" | null;
  questions: { id: string; text: string; createdAt: string }[];
};

// One person needed for one service item on one booking.
export type Gig = {
  id: string;
  accountId: string;
  bookingId: string;
  itemId: string | null;
  itemName: string;
  skill: Skill;
  eventDate: string; // serialized DATE
  status: GigStatus;
  filledById: string | null;
  payMin: number | null;
  payMax: number | null;
  eventType: string | null;
  guestCount: number | null;
  startTime: string | null;
  endTime: string | null;
  town: string | null;
  arrivalNotes: string | null;
  createdAt: string;
  updatedAt: string;
  booking: { id: string; customerName: string; eventDate: string; eventTime: string | null; address: string | null; occasion: string | null; status: BookingStatus; leadId: string | null; rush: boolean; retainerPaid: boolean; confirmedAt?: string | null; balancePaymentPreference: BalancePreference; agreement: AgreementInfo | null };
  filledBy: { id: string; name: string } | null;
  offers: GigOffer[];
};

// The gig plus every active crew member with its skill.
export type GigDetail = Gig & {
  candidates: { id: string; name: string; phone: string | null; email: string | null; smsConsent: boolean }[];
  // What the booking could fill in for the crew page; null where it had nothing.
  prefill: { eventType: string | null; startTime: string | null; endTime: string | null; town: string | null; guestCount: number | null };
};

export type BidsSummaryRow = {
  id: string;
  role: string;
  itemName: string;
  eventDate: string;
  town: string | null;
  invited: number;
  bidsIn: number;
  declines: number;
  deadlineAt: string | null;
  lowestBid: number | null;
  readyToPick: boolean;
};

// The slim gig view carried on an admin booking.
export type BookingGig = {
  id: string;
  itemId: string | null;
  itemName: string;
  skill: Skill;
  status: GigStatus;
  filledBy: { id: string; name: string } | null;
};

// One row of a bulk-add file as the server read it. problems empty means
// it will be created.
export type BulkRow = {
  line: number;
  name: string;
  category: string;
  categoryNew: boolean;
  price: number | null;
  billedPer: string | null;
  skills: Skill[];
  startingUnits: number;
  notes: string | null;
  problems: string[];
};

export type BulkPreview = {
  headers: string[];
  missingHeaders: string[];
  rows: BulkRow[];
  creatable: number;
  categoriesNew: string[];
  categoriesReused: string[];
};

export type BulkSummary = {
  created: number;
  skipped: { line: number; name: string; reasons: string[] }[];
  categoriesNew: string[];
  categoriesReused: string[];
  itemIds: string[];
};

// What deleting an item would touch. packages is every package, Draft or
// Published, that lists it, with how many distinct items each holds (so a
// count of 1 means the package would be left empty). heldByBookings is the
// number of Confirmed or Completed bookings holding one of the item's
// units; the delete is refused while that is above zero.
export type ItemUsage = {
  packages: { id: string; name: string; status: PackageStatus; itemCount: number }[];
  heldByBookings: number;
};

export type ItemDeleteResult = {
  ok: true;
  removedFrom: { id: string; name: string }[];
  unpublished: { id: string; name: string }[];
};

// What deleting a whole selection would touch. blocked lists the items a
// live booking holds (the delete refuses while it is not empty); each
// package says how many of its items are selected and whether that is all
// of them, which is what unpublishes a Published one.
export type BulkItemUsage = {
  items: { id: string; name: string }[];
  blocked: { id: string; name: string; heldByBookings: number }[];
  packages: { id: string; name: string; status: PackageStatus; itemCount: number; selectedCount: number; emptied: boolean }[];
};

export type BulkItemDeleteResult = {
  ok: true;
  deleted: number;
  removedFrom: { id: string; name: string }[];
  unpublished: { id: string; name: string }[];
};

export type AskGoMessage = { role: "user" | "assistant"; content: string };

// An item as customers see it: the same allowlist the public catalog uses.
// No notes, no account, no timestamps.
export type RecommendItem = {
  id: string;
  name: string;
  category: string;
  price: number | null;
  priceUnit: string | null;
  photoUrl: string | null;
  hasUnits: boolean;
  addonGroups: { id: string; name: string; required: boolean; addons: { id: string; name: string; priceDelta: number }[] }[];
};

export type RecommendResponse =
  | { ready: false; message: string; suggestConcierge: false }
  | { ready: true; message: string; items: RecommendItem[]; total: number; suggestConcierge: boolean };

// The name of a LeadStatusRow. Columns are configurable in Settings, so
// this is a plain string, not a fixed union.
export type LeadStatus = string;
export type LeadSource = "ask-go" | "manual" | "phone" | "website" | "storefront" | "concierge";

export type LeadStatusRow = {
  id: string;
  accountId: string;
  name: string;
  position: number;
  createdAt: string;
};

export type LeadItems = {
  items: { id: string; name: string; category: string; price: number | null; priceUnit: string | null }[];
  total: number;
  // Ask GO thought this party warranted a planning call. Absent on older leads.
  suggestConcierge?: boolean;
};

export type Lead = {
  id: string;
  accountId: string;
  status: LeadStatus;
  source: LeadSource;
  sortOrder: number;
  tags: string[];
  customerName: string | null;
  contact: string | null;
  occasion: string | null;
  dateOfInterest: string | null; // serialized DATE, "YYYY-MM-DDT00:00:00.000Z"
  notes: string | null;
  theme: string | null;
  itemsReturned: LeadItems | null;
  // A slim view of the bookings made from this lead, with their add-ons.
  bookings?: LeadBooking[];
  createdAt: string;
  updatedAt: string;
};

export type LeadBooking = {
  id: string;
  eventDate: string;
  eventTime: string | null;
  status: BookingStatus;
  rush: boolean;
  retainerPaid: boolean;
  confirmedAt?: string | null;
  balancePaymentPreference: BalancePreference;
  agreement: AgreementInfo | null;
  total: string | null;
  addons: BookingAddon[];
};

export type NewLead = {
  customerName: string;
  contact: string;
  occasion: string;
  dateOfInterest: string;
  notes: string;
  status: LeadStatus;
  // Block F3a: phone (called or came in) or manual (anything else).
  source?: "phone" | "manual";
};

export type LeadPatch = Partial<Pick<Lead, "customerName" | "contact" | "occasion" | "notes" | "status" | "tags">> & {
  dateOfInterest?: string | null; // "YYYY-MM-DD" or null to clear
};

export type LeadActivity = {
  id: string;
  leadId: string;
  text: string;
  createdAt: string;
  // The staff member behind the entry, when there was one.
  userName?: string | null;
  // Block F3a: call, text, email, status, or null for a plain note.
  kind?: string | null;
};

export const UNIT_STATUSES = ["Available", "Booked", "Maintenance"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

export type Unit = {
  id: string;
  itemId: string;
  label: string;
  status: UnitStatus;
  createdAt: string;
  updatedAt: string;
};

export type NewUnit = { itemId: string; label: string; status: UnitStatus };
export type UnitPatch = Partial<Pick<Unit, "label" | "status">>;

// "Cart #1" numbers from 1; a pattern without "#n" numbers from 1 too.
export type BulkUnitsRequest = { itemIds: string[]; labelPattern: string; quantity: number; status: UnitStatus };
export type BulkUnitsResult = { created: number; items: { itemId: string; labels: string[] }[] };

export const PACKAGE_STATUSES = ["Draft", "Published"] as const;
export type PackageStatus = (typeof PACKAGE_STATUSES)[number];

export type PackageItemRow = {
  packageId: string;
  itemId: string;
  quantity: number;
  item: { id: string; name: string; category: string; price: string | null; priceUnit: string | null };
};

export type Package = {
  id: string;
  accountId: string;
  name: string;
  description: string | null;
  price: string; // serialized Decimal, the manual bundle price
  status: PackageStatus;
  // Short customer-facing search terms, suggested by Claude and edited.
  keywords: string[];
  // The storefront sub-occasions it is offered under; one or more to publish.
  occasions: string[];
  photoUrl: string | null;
  // Block A2: short display lines for the storefront card, both optional.
  tag: string | null;
  guestNote: string | null;
  // Block A8: "fixed" or "per_guest"; the rest only mean something per guest.
  pricingMode: "fixed" | "per_guest";
  basePrice: string | null; // serialized Decimal
  minGuests: number | null;
  maxGuests: number | null;
  items: PackageItemRow[];
  createdAt: string;
  updatedAt: string;
};

export type PackageInput = {
  name: string;
  description: string;
  tag: string;
  guestNote: string;
  keywords: string[];
  occasions: string[];
  price: string;
  photoUrl: string;
  // Block A8.
  pricingMode: "fixed" | "per_guest";
  basePrice: string;
  minGuests: string;
  maxGuests: string;
  items: { itemId: string; quantity: number }[];
};

// The stage set by hand. What a booking reads as (Confirmed only when it is
// Signed with the retainer paid) is displayStatus in ./bookingStatus.
export { BOOKING_STAGES } from "./bookingStatus";
export type BookingStatus = BookingStage;

// What a customer agreed to on a booking, slim. The contract fields are
// reserved for the signed-contract integration and are null until then.
export type AgreementInfo = {
  id: string;
  checkboxChecked: boolean;
  agreedAt: string;
  contractProvider: string | null;
  contractExternalId: string | null;
  contractStatus: string | null;
  contractUrl: string | null;
  // Block T1: go-v2 or null, and the sign-and-pay date a checkout contract pinned.
  format?: string | null;
  confirmByDate?: string | null;
  contractSentAt?: string | null;
  policyVersion: { id: string; version: number };
  // Block FIX1: the wording as the customer saw it, numbers filled in.
  policyTextSeen?: string | null;
};

// Block T1: the delivery location, the address check and the tier.
export type AddressCheck = "verified" | "needs_check" | "not_checked";
export type PaymentRow = {
  id: string;
  kind: string;
  amountCents: number;
  currency: string;
  method: string;
  status: string;
  refundedCents: number;
  failureReason: string | null;
  note: string | null;
  recordedByName: string | null;
  paidAt: string | null;
  createdAt: string;
};
export type PaymentsView = {
  stripeConfigured: boolean;
  stripeMode: "test" | "live" | null;
  money: { totalCents: number | null; retainerDueCents: number | null; retainerPaidCents: number; paidCents: number; balanceDueCents: number | null; retainerPaid: boolean; balancePaid: boolean };
  disputeFlaggedAt: string | null;
  disputeNote: string | null;
  payments: PaymentRow[];
};

export type Booking = {
  id: string;
  accountId: string;
  leadId: string | null;
  eventDate: string; // serialized DATE, "YYYY-MM-DDT00:00:00.000Z"
  eventTime: string | null;
  address: string | null;
  customerName: string;
  // Both required for new bookings; either can be null on rows from before
  // the contact split, which sorted the old single value into one side.
  phone: string | null;
  email: string | null;
  // The stage set by hand.
  status: BookingStatus;
  // What it reads as, computed: Confirmed when Signed and retainerPaid, or
  // (Block F1) a paid booking that needs no contract.
  displayStatus: DisplayStatus;
  // Booked or moved inside the minimum notice window. Visibility only.
  rush: boolean;
  retainerPaid: boolean;
  // Block F1: when a booking that needs no contract became Confirmed.
  confirmedAt: string | null;
  payLinkSentAt: string | null;
  payLinkSentByName: string | null;
  occasion: string | null;
  balancePaymentPreference: BalancePreference;
  // The balance (total less the retainer) has been paid; ticked by hand.
  balancePaid: boolean;
  // Null on bookings made before agreements existed.
  agreement: AgreementInfo | null;
  // The GO contract's details. All optional; see ContractDetailsPatch.
  guestOfHonor: string | null;
  ageRange: string | null;
  expectedGuests: number | null;
  timeFrom: string | null;
  timeTo: string | null;
  venueName: string | null;
  venuePhone: string | null;
  onsiteContactName: string | null;
  onsiteContactPhone: string | null;
  planner: string | null;
  mailingAddress: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phoneHome: string | null;
  phoneWork: string | null;
  phoneCell: string | null;
  specialRequests: string | null;
  discountPercent: string | null; // serialized Decimal
  discountAmount: string | null; // serialized Decimal
  discountDescription: string | null;
  contractServices: Record<string, ServiceRowOverride> | null;
  customerId: string | null; // set when booked from a customer account
  total: string | null; // what the customer was quoted, add-ons included
  // Block T1.
  tier: 1 | 2 | 3 | null;
  placeId: string | null;
  addressLat: number | null;
  addressLng: number | null;
  setupLat: number | null;
  setupLng: number | null;
  setupNotes: string | null;
  addressCheck: AddressCheck | null;
  addressCheckReason: string | null;
  addressCheckedAt: string | null;
  addressCheckedByName: string | null;
  disputeFlaggedAt: string | null;
  disputeNote: string | null;
  // Tier 2, retainer unpaid past the contract's sign-and-pay date.
  retainerOverdue: boolean;
  // Block A11.
  isWedding: boolean;
  weddingDetailsMissing: boolean;
  addons: BookingAddon[];
  gigs: BookingGig[];
  unitIds: string[];
  // Block FIX1: items that hold no unit (per-guest catering by default).
  lines?: BookingLineRow[];
  guestCount?: number | null;
  createdAt: string;
  updatedAt: string;
};

export type BookingPatch = {
  leadId?: string | null;
  eventDate?: string;
  customerName?: string;
  phone?: string;
  email?: string;
  status?: BookingStatus;
  unitIds?: string[];
  eventTime?: string | null;
  address?: string | null;
  retainerPaid?: boolean;
  balancePaid?: boolean;
  balancePaymentPreference?: BalancePreference;
  guestOfHonor?: string | null;
  ageRange?: string | null;
  expectedGuests?: number | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  venueName?: string | null;
  venuePhone?: string | null;
  onsiteContactName?: string | null;
  onsiteContactPhone?: string | null;
  planner?: string | null;
  mailingAddress?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  phoneHome?: string | null;
  phoneWork?: string | null;
  phoneCell?: string | null;
  specialRequests?: string | null;
  discountPercent?: number | null;
  discountAmount?: number | null;
  discountDescription?: string | null;
  contractServices?: Record<string, ServiceRowOverride> | null;
};

// Staff overrides for one row of the contract's services table.
export type ServiceRowOverride = { checked?: boolean | null; details?: string | null; feeCents?: number | null };

export type ServiceRow = { id: string; column: "left" | "right"; position: number; label: string; isGroupHeading: boolean; categories: string[]; itemWords: string[]; itemIds: string[] };
export type ServiceRowInput = Omit<ServiceRow, "id" | "position"> & { id?: string };

export type GoClause = { title: string; body: string };
export type GoTermsContent = {
  header: { title: string; confirmByLine: string; nonRefundableLine: string };
  terms: { heading: string; pageHeader: string; pageSubheader: string; clauses: GoClause[] };
  servicesNote: string;
  paymentNote: string;
  acceptance: { heading: string; text: string; esignLabel: string; confirmLine: string; nonRefundableLine: string };
};
export type TermsVersionInfo = { id: string; version: number; content: GoTermsContent; createdAt: string; agreements: number };

export type ContractStatusInfo = {
  format: "sections" | "go-v2";
  decided: boolean;
  readiness: string | null;
  goSigner: { printedName: string; signedAt: string | null } | null;
  goSignerConfigured: boolean;
};

// Account-wide settings: rush notice, review routing, retainer.
export type AccountSettings = {
  minBookingNoticeHours: number;
  // Null until a real number is set.
  rushContactPhone: string | null;
  // Block F2: review by amount, per occasion group, and the default.
  reviewAmountWedding: number;
  reviewAmountCorporate: number;
  reviewAmountKids: number;
  reviewAmountAdult: number;
  reviewAmountDefault: number;
  // Business days in which staff promise to contact a customer in review.
  requestResponseDays: number;
  // Days after the retainer was first asked for; 0 switches one off.
  retainerReminderDay1: number;
  retainerReminderDay2: number;
  retainerReminderDay3: number;
  // Block F3a.
  holdReminderEmails: boolean;
  payLinksOpenStorefront: boolean;
  maxItemsPerBooking: number;
  // Block LAUNCH1: the delivery area.
  deliveryRadiusMiles: number;
  deliveryCenterZip: string;
  deliveryOutsideMessage: string;
  depositPercentage: number;
  cancellationWindowDays: number;
  requireAgreementCheckbox: boolean;
  staffNotifyPhone: string | null;
  staffNotifyEmail: string | null;
  balanceReminderWindowDays: number;
  authorizedSignerName: string | null;
  authorizedSignerTitle: string | null;
  aiDailyCap: number;
  directBookingDailyCap: number;
  requireBotCheck: boolean;
  holdReleaseDays: number;
  contractCompanyName: string;
  contractAddressLine: string;
  contractPhone: string;
  contractEmail: string;
  contractWebsite: string;
  contractFooterLine: string;
  contractLogoSet: boolean;
  balanceDueDays: number;
  rescheduleFeePercent: number;
  outsidePlannerChargePercent: number;
  returnedCheckFee: number;
  signAndPayWindowDays: number;
  useGoContract: boolean;
  // Block T1.
  contractRequiredOver: number;
  contractRequiredForCrewed: boolean;
  contractHoldReleaseDays: number;
  tier1Collect: "retainer" | "full";
  saveCardForBalance: boolean;
  // Block A10.
  digestEmail: string;
  digestEnabled: boolean;
  // Block A5.
  requireCustomerAccount: boolean;
};

export type PolicyVersionInfo = { id: string; version: number; text: string; createdAt: string; agreements: number };

// An item as the public catalog returns it for one date: only items with a
// free unit or a free person that day, with how many.
export type AvailableItem = RecommendItem & { freeUnits: number };

export type CustomerMatch = { id: string; name: string | null; phone: string; email: string };

// What the admin's New booking sends. It is the storefront's direct
// booking plus a quantity per item, an optional price, and the staff-only
// fields: that the customer agreed, and which design request this turns
// into a booking.
export type StaffBookingRequest = {
  customerId?: string;
  customerName: string;
  phone: string;
  email: string;
  itemIds: string[];
  quantities: Record<string, number>;
  addons: Record<string, string[]>;
  eventDate: string;
  eventTime?: string;
  address?: string;
  total?: number | null;
  occasion?: string;
  balancePaymentPreference: BalancePreference;
  // Block F3b: optional. A record that the customer agreed by phone.
  agreed?: boolean;
  packageId?: string;
  guestCount?: number;
  setupNotes?: string;
  designRequestId?: string;
  // Block F3a: the lead this booking is being built from.
  leadId?: string;
  // Block F1: false when staff unticked "Send it now".
  sendPayLink?: boolean;
};

export type StaffBookingResult =
  | { reviewRequired?: false; bookingId: string; leadId: string; stage: DisplayStatus; rush: boolean; total: number | null; payLink?: { sent: boolean; step: string; amountCents: number | null; why: string | null; sentTo?: { channel: string; to: string }[] } }
  | { reviewRequired: true; designRequestId: string; reasons: ("threshold" | "occasion")[]; reviewReason?: string | null; total: number | null; message: string };

export type DesignRequest = {
  id: string;
  // Block F3b: the lead this request hangs on (null on older requests).
  leadId?: string | null;
  status: "Open" | "Converted" | "Dismissed";
  reasons: ("threshold" | "occasion")[];
  occasion: string | null;
  eventDate: string;
  eventTime: string | null;
  address: string | null;
  customerName: string;
  phone: string | null;
  email: string | null;
  customerId: string | null;
  packageId: string | null;
  total: number | null;
  balancePaymentPreference: BalancePreference;
  notes: string | null;
  bookingId: string | null;
  createdAt: string;
  // Block F2: why it went to review, and everything the customer gave.
  reviewReason: string | null;
  placeId: string | null;
  addressLat: number | null;
  addressLng: number | null;
  setupLat: number | null;
  setupLng: number | null;
  setupNotes: string | null;
  eventAddressSameAsHome: boolean;
  guestCount: number | null;
  mapsUrl: string | null;
  dismissReason: string | null;
  dismissedAt: string | null;
  dismissedByName: string | null;
  customerToldAt: string | null;
  customerTold?: { sent: boolean; why: string | null };
  cart: {
    items: { itemId: string; name: string; quantity: number; price: number | null }[];
    addons: { itemId: string; addonId: string | null; itemName: string; groupName: string; addonName: string; priceDelta: number; quantity: number }[];
    package: { id: string; name: string; price: number } | null;
    computedTotal: number | null;
  };
};

// One line of the send log: a text or email the system tried to send.
// stageMoved is only on the reply to "Send contract link": the send moved the
// booking from Held to Contract Sent.
// status is our attempt (sent, failed, skipped-*); confirmation is what n8n
// reported afterwards (delivered or failed), if it has.
export type MessageLogRow = {
  id: string;
  stageMoved?: boolean;
  triggerKey: string | null;
  idempotencyKey: string | null;
  journey: "lead" | "client" | "crew" | null;
  leadId: string | null;
  channel: "sms" | "email";
  direction: string;
  source: "admin" | "n8n";
  purpose: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  error: string | null;
  providerRef: string | null;
  bookingId: string | null;
  designRequestId: string | null;
  crewMemberId: string | null;
  gigId: string | null;
  confirmation: "delivered" | "failed" | null;
  confirmationAt: string | null;
  confirmationDetail: string | null;
  createdAt: string;
  sentByName?: string | null;
};

export type MessageSummary = {
  days: number;
  sms: { total: number; sent: number; failed: number; skipped: number; delivered: number };
  email: { total: number; sent: number; failed: number; skipped: number; delivered: number };
  lastAt: string | null;
};

export type MessageTarget = { bookingId: string } | { designRequestId: string } | { leadId: string } | { crewMemberId: string };

// Settings > Messages: one automated message, with its two channels.
export type TemplateChannel = {
  enabled: boolean;
  customized: boolean;
  subject: string;
  body: string;
  defaultSubject: string;
  defaultBody: string;
};

export type MessageTrigger = {
  key: string;
  journey: "lead" | "client" | "crew";
  sendClass: "transactional" | "reminder" | "nurture";
  label: string;
  when: string;
  stopsWhen: string;
  tokens: string[];
  wired: boolean;
  unwiredReason: string | null;
  note: string | null;
  sms: TemplateChannel;
  email: TemplateChannel;
};

export type TokenInfo = { key: string; label: string; example: string; unavailable?: string };

export type TemplatePreview = {
  subject: string | null;
  body: string;
  notAllowed: string[];
  record: { kind: string; label: string } | null;
  fromSample: string[];
  sms: { characters: number; segments: number; encoding: "GSM-7" | "Unicode"; perSegment: number } | null;
};

// The scheduler, as the admin sees it (server/automation/planner.ts).
export type TimelineItem = {
  what: string;
  triggerKey: string;
  channel: "sms" | "email";
  state: "sent" | "scheduled" | "due" | "skipped" | "blocked" | "stopped" | "paused" | "waiting" | "failed_final";
  reason: string | null;
  dueAt: string;
  sendAt: string;
  when: string;
  attempts: number;
};
export type TimelineEntry = { name: string; enrolled: boolean; notEnrolled: string | null; summary: string; items: TimelineItem[]; phone: string | null; optedOut: boolean };
export type Timeline = { paused: boolean; entries: TimelineEntry[] };
export type UpcomingEntry = { journey: "lead" | "client" | "crew"; kind: string; recordId: string; name: string; href: string; what: string; channel: string; sendAt: string; when: string; state: string; reason?: string };
export type FailedEntry = { id: string; triggerKey: string | null; channel: string; recipient: string; error: string | null; at: string; href: string | null };
export type UpcomingView = { entries: UpcomingEntry[]; needsAttention: number; failed: FailedEntry[] };
export type RunCounts = { records: number; due: number; sent: number; failed: number; blocked: number; skipped: number; other: number };
export type RunLine = { journey: string; kind: string; recordId: string; name: string; href: string; trigger: string; what: string; channel: string; dueAt: string; result: string; reason?: string };
export type RunResult = { dryRun: boolean; ranAt: string; durationMs: number; counts: Record<"lead" | "client" | "crew" | "total", RunCounts>; lines: RunLine[]; needsAttention: number; holds: { days: number; dryRun: boolean; released: { bookingId: string; customerName: string; eventDate: string; heldDays: number }[] } };

// Settings > Integrations > Google Calendar.
export type GoogleCalendarInfo = {
  connected: boolean;
  email: string | null;
  connectedAt: string | null;
  calendarId: string | null;
  invitesCalendarId: string | null;
  sendInvites: boolean;
  syncStage: "Confirmed" | "Signed";
  needsReconnect: boolean;
  lastSyncAt: string | null;
  lastSyncResult: { ranAt: string; checked: number; created: number; updated: number; deleted: number; unchanged: number; failed: number; errors: string[] } | null;
  configProblem: string | null;
  calendars: { id: string; summary: string; primary: boolean }[];
  calendarError: string | null;
  redirectUri: string;
  scopes: string[];
};

// Staff accounts (Block U).
export type AdminRole = "Owner" | "Staff";
export type AdminUser = {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  active: boolean;
  twoStep: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  invitePending: boolean;
};
export type TeamUser = AdminUser & { inviteExpiresAt: string | null };
export type AuditRow = { id: string; userName: string; action: string; detail: string | null; createdAt: string };

// Block A6: a Home page photo as the admin list reads it.
export type HeroSlide = {
  id: string;
  altText: string;
  width: number;
  height: number;
  sortOrder: number;
  active: boolean;
  createdAt: string;
  url: string;
  thumbnailUrl: string;
};

// Block A10: a staff notification, and a page of them.
export type NotificationRow = { id: string; type: string; title: string; body: string; link: string; createdAt: string; readAt: string | null };
export type NotificationList = { items: NotificationRow[]; page: number; limit: number; total: number; unread: number; types: { type: string; label: string }[] };

// Block A11: the wedding details as staff see them.
export type WeddingShownSection = { key: string; number: number; title: string; subtitle: string; required: boolean; done: boolean; rows: { group: string | null; label: string; value: string | null }[] };
export type WeddingStaffView = {
  bookingId: string;
  isWedding: boolean;
  weddingOverride: boolean | null;
  automatic: boolean;
  details: {
    status: "not_started" | "in_progress" | "submitted";
    templateVersion: number;
    eventDate: string;
    dueDate: string;
    requiredDone: number;
    requiredTotal: number;
    submittedAt: string | null;
    submittedBy: string | null;
    unlockedAt: string | null;
    unlockReason: string | null;
    changeRequestedAt: string | null;
    changeRequestNote: string | null;
    sections: WeddingShownSection[];
  } | null;
};

// ---- Block F1: the money path ----------------------------------------------------
export type PayLinkView = {
  step: "closed" | "sign" | "retainer" | "balance" | "nothing";
  amountCents: number | null;
  explain: string;
  canSend: boolean;
  link: string;
  hasPhone: boolean;
  hasEmail: boolean;
  lastSentAt: string | null;
  lastSentByName: string | null;
  retainerRequestedAt: string | null;
};
export type RefundRecord = { id: string; amountCents: number; refundedOn: string; method: string; note: string | null; recordedByName: string | null; createdAt: string; cancellationRequestId: string | null };
export type CancellationRequestView = {
  id: string;
  status: "Open" | "Approved" | "Declined";
  reason: string | null;
  createdAt: string;
  paidAtRequestCents: number;
  paidCents: number;
  retainerPaidCents: number;
  termsAcceptedAt: string | null;
  termsText: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  customerToldAt: string | null;
  booking: { id: string; customerName: string; phone: string | null; email: string | null; eventDate: string; eventTime: string | null; status: string; retainerPaid: boolean; confirmedAt: string | null; leadId: string | null; totalCents: number | null };
  refunds: RefundRecord[];
};
export type MoneyOverview = {
  moneyIn: { days: number; totalCents: number; payments: { id: string; bookingId: string; customerName: string; eventDate: string; kind: string; method: string; amountCents: number; paidAt: string }[] };
  waiting: {
    balanceDays: number;
    retainers: { bookingId: string; customerName: string; eventDate: string; status: string; amountCents: number; needsSignature: boolean; requestedAt: string | null; payLinkSentAt: string | null }[];
    balances: { bookingId: string; customerName: string; eventDate: string; status: string; amountCents: number; dueDate: string; overdue: boolean }[];
  };
};

// ---- Block F3a: the command center ------------------------------------------------
export type InboxTabKey = "all" | "new" | "requests" | "cancellations" | "follow-up" | "booked" | "lost";
export type InboxRow = {
  key: string;
  kind: "lead" | "request";
  id: string;
  tabs: InboxTabKey[];
  bucket: "new" | "follow-up" | "booked" | "lost" | "request";
  source: string;
  name: string;
  phone: string | null;
  email: string | null;
  contactText: string | null;
  wants: string;
  eventDate: string | null;
  createdAt: string;
  ageDays: number;
  stage: string;
  nextAction: { code: string; label: string; urgent: boolean };
  followUpOn: string | null;
  bookingId: string | null;
  cancellationRequestId: string | null;
  // Block F3b: an open storefront request on this lead.
  requestId: string | null;
};
export type Inbox = { tabs: { key: InboxTabKey; label: string; count: number }[]; rows: InboxRow[]; lostReasons: string[]; contactKinds: string[]; columns: string[] };
export type LeadDetail = {
  id: string;
  source: string;
  sourceKey: string;
  stage: string;
  name: string | null;
  contact: string | null;
  phone: string | null;
  email: string | null;
  createdAt: string;
  occasion: string | null;
  dateOfInterest: string | null;
  notes: string | null;
  theme: string | null;
  itemsReturned: LeadItems | null;
  tags: string[];
  firstContactedAt: string | null;
  lastContactedAt: string | null;
  followUpOn: string | null;
  followUpNote: string | null;
  lostReason: string | null;
  lostNote: string | null;
  lostAt: string | null;
  storeLinkSentAt: string | null;
  automationPaused: boolean;
  possibleMatches: { id: string; name: string; source: string; stage: string; createdAt: string }[];
  bookings: {
    id: string;
    status: string;
    retainerPaid: boolean;
    confirmedAt: string | null;
    eventDate: string;
    eventTime: string | null;
    occasion: string | null;
    guestCount: number | null;
    address: string | null;
    mapsUrl: string | null;
    setupNotes: string | null;
    total: number | null;
    tier: number | null;
    packageName: string | null;
    items: string[];
    addons: { itemName: string; groupName: string; addonName: string }[];
  }[];
};
export type TodayItem = { key: string; open: { kind: "lead" | "request" | "booking"; id: string }; title: string; detail: string; button: string };
export type TodayColumn = { key: "close" | "nurture" | "after"; label: string; help: string; empty: string; count: number; groups: { key: string; label: string; items: TodayItem[] }[] };
export type TodayView = { today: string; moneyIn: MoneyOverview["moneyIn"]; columns: TodayColumn[] };
// What New booking is filled in from when staff build a booking for a lead.
export type LeadPrefill = { id: string; name: string; phone: string; email: string; date: string; itemIds: string[] };

// Block F3b: the Bookings list and the booking popup.
export type BookingViewKey = "needs-action" | "upcoming" | "past" | "cancelled";
export type BookingNeed = { code: string; label: string };
export type BookingNextAction = { code: "decide-cancellation" | "send-contract" | "send-pay-link" | "wedding-details" | "assign-crew" | "none"; label: string };
export type BookingListRow = {
  id: string;
  leadId: string | null;
  views: BookingViewKey[];
  eventDate: string;
  eventTime: string | null;
  customerName: string;
  email: string | null;
  phone: string | null;
  occasion: string | null;
  items: string;
  total: number | null;
  status: string;
  needs: BookingNeed[];
  nextAction: BookingNextAction;
  rush: boolean;
};
export type BookingsList = { today: string; views: { key: BookingViewKey; label: string; help: string; count: number }[]; statuses: string[]; rows: BookingListRow[] };
export type BookingSummary = {
  today: string;
  row: BookingListRow;
  lead: { id: string; name: string | null } | null;
  where: { address: string | null; mapsUrl: string | null; setupNotes: string | null; guestCount: number | null };
  money: { total: number | null; paid: number; owedNow: number | null; owedStep: string; retainer: number | null; retainerPaid: boolean; balance: number; balancePaid: boolean; balanceDueDate: string | null };
  paperwork: {
    path: "contract" | "policy";
    policy: { needed: boolean; by: "customer" | "staff" | "nobody"; via: string | null; at: string | null; version: number | null; line: string; acceptedText: string | null };
    contract: { status: string; sentAt: string | null; signedAt: string | null; pdfUrl: string | null; waitingOn?: string | null } | null;
    weddingDetailsMissing: boolean;
  };
  history: { at: string; text: string; by: string | null }[];
};
// Block LAUNCH1: the delivery area as New booking shows it (a warning only).
export type StaffDeliveryArea = { status: "inside" | "outside" | "unknown"; outside: boolean; miles: number | null; radiusMiles: number; message: string | null; warning: string | null };
export type StaffPreview = { total: number | null; review: { required: boolean; sentence: string | null }; path: "contract" | "policy"; why: string; retainerPercent: number; retainer: number | null; collectsFull: boolean; payLinksOpenStorefront: boolean; deliveryArea?: StaffDeliveryArea | null };
export type StaffAddressCheck = { exact: boolean | null; formattedAddress: string | null; reason: string | null; deliveryArea?: StaffDeliveryArea | null };

// Block FIX1: an item on a booking that holds no unit, as it was priced.
export type BookingLineRow = { id: string; itemId: string | null; itemName: string; quantity: number; guests: number | null; perGuest: boolean; unitPrice: string | null; lineTotal: string | null };

// Block FIX1: the Rental policy screen.
export type PolicyScreen = {
  current: PolicyVersionInfo;
  versions: PolicyVersionInfo[];
  asCustomersSeeIt: string;
  hardcoded: string[];
  suggested: string | null;
  draft: { text: string; savedAt: string | null; savedBy: string | null; asCustomersSeeIt: string; hardcoded: string[] } | null;
};

// Block LAUNCH1: who an item suits. Ask GO never offers an adults only item
// for a kids party.
export type ItemAudience = "all_ages" | "kids" | "teens_adults" | "adults_only";
export const ITEM_AUDIENCE_OPTIONS: { value: ItemAudience; label: string }[] = [
  { value: "all_ages", label: "All ages" },
  { value: "kids", label: "Kids" },
  { value: "teens_adults", label: "Teens and adults" },
  { value: "adults_only", label: "Adults only (21+)" },
];
