import type {
  PolicyScreen,
  StaffAddressCheck,
  BookingSummary,
  BookingsList,
  StaffPreview,
  AdminRole,
  AdminUser,
  AuditRow,
  TeamUser,
  BidsSummaryRow,
  GoogleCalendarInfo,
  ContractStatusInfo,
  GoTermsContent,
  ServiceRow,
  ServiceRowInput,
  TermsVersionInfo,
  RunResult,
  Timeline,
  UpcomingView,
  AddonGroup,
  AskGoMessage,
  Booking,
  BookingPatch,
  BulkPreview,
  BulkSummary,
  BulkUnitsRequest,
  BulkUnitsResult,
  CrewMember,
  CrewMemberInput,
  Gig,
  GigDetail,
  Item,
  BulkItemDeleteResult,
  BulkItemUsage,
  ItemDeleteResult,
  ItemUsage,
  Lead,
  LeadActivity,
  LeadPatch,
  LeadStatus,
  LeadStatusRow,
  AvailableItem,
  CustomerMatch,
  StaffBookingRequest,
  StaffBookingResult,
  AccountSettings,
  PaymentsView,
  MessageLogRow,
  MessageSummary,
  MessageTrigger,
  TemplatePreview,
  TokenInfo,
  MessageTarget,
  DesignRequest,
  PolicyVersionInfo,
  NewItem,
  NewLead,
  NewUnit,
  Package,
  PackageInput,
  NotificationList,
  WeddingStaffView,
  RecommendResponse,
  SkillRow,
  Unit,
  UnitPatch,
 HeroSlide, PayLinkView, RefundRecord, CancellationRequestView, MoneyOverview, Inbox, LeadDetail, TodayView } from "./types";

export const AUTH_EXPIRED_EVENT = "auth:expired";

async function asJson<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return body as T;
}

function jsonRequest(method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export function getAuthStatus(): Promise<{ authenticated: boolean; user: AdminUser | null }> {
  return fetch("/api/auth/me").then((res) => res.json());
}

// The sign-in calls don't go through asJson: a wrong password or code is an
// expected failure, not an expired session, so it must not fire
// AUTH_EXPIRED_EVENT. A 429 arrives the same way, with the server's own
// message, and is shown as is.
async function plainPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, jsonRequest("POST", body));
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? "Request failed");
  return data as T;
}

export type LoginResult = { ok: true; twoStep: boolean; user?: AdminUser };

export const login = (email: string, password: string): Promise<LoginResult> => plainPost("/api/auth/login", { email, password });
export const loginTwoStep = (code: string): Promise<{ ok: true; user: AdminUser }> => plainPost("/api/auth/two-step", { code });
export const forgotPassword = (email: string): Promise<{ ok: true; message: string }> => plainPost("/api/auth/forgot", { email });
export const setPasswordWithToken = (token: string, password: string): Promise<LoginResult> => plainPost("/api/auth/set-password", { token, password });
export async function tokenInfo(token: string): Promise<{ kind: "invite" | "reset"; name: string; email: string }> {
  const res = await fetch(`/api/auth/token?token=${encodeURIComponent(token)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? "That link is not valid.");
  return data;
}
export const changePassword = (current: string, next: string): Promise<{ ok: true }> => fetch("/api/auth/password", jsonRequest("POST", { current, next })).then(asJson<{ ok: true }>);
export const twoStepSetup = (): Promise<{ secret: string; otpauth: string; qrSvg: string }> => fetch("/api/auth/two-step/setup", jsonRequest("POST")).then(asJson<{ secret: string; otpauth: string; qrSvg: string }>);
export const twoStepConfirm = (code: string): Promise<{ ok: true; backupCodes: string[] }> => fetch("/api/auth/two-step/confirm", jsonRequest("POST", { code })).then(asJson<{ ok: true; backupCodes: string[] }>);
export const twoStepDisable = (password: string): Promise<{ ok: true }> => fetch("/api/auth/two-step/disable", jsonRequest("POST", { password })).then(asJson<{ ok: true }>);

// Settings > Team (owners only).
export const getTeam = (): Promise<{ users: TeamUser[] }> => fetch("/api/team").then(asJson<{ users: TeamUser[] }>);
export const inviteTeamMember = (input: { name: string; email: string; role: AdminRole }): Promise<AdminUser> => fetch("/api/team/invites", jsonRequest("POST", input)).then(asJson<AdminUser>);
export const resendTeamInvite = (id: string): Promise<{ ok: true; expiresAt: string }> => fetch(`/api/team/${id}/resend-invite`, jsonRequest("POST")).then(asJson<{ ok: true; expiresAt: string }>);
export const revokeTeamInvite = (id: string): Promise<{ ok: true }> => fetch(`/api/team/${id}/revoke-invite`, jsonRequest("POST")).then(asJson<{ ok: true }>);
export const changeTeamRole = (id: string, role: AdminRole): Promise<AdminUser> => fetch(`/api/team/${id}`, jsonRequest("PATCH", { role })).then(asJson<AdminUser>);
export const removeTeamMember = (id: string): Promise<{ ok: true }> => fetch(`/api/team/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
export const getTeamAudit = (): Promise<AuditRow[]> => fetch("/api/team/audit").then(asJson<AuditRow[]>);

// Ends the session on the server (the row is deleted), then the gate
// shows the login screen.
export function logout(): Promise<{ ok: true }> {
  return fetch("/api/auth/logout", jsonRequest("POST")).then(asJson<{ ok: true }>);
}

export function getItems(): Promise<Item[]> {
  return fetch("/api/items").then(asJson<Item[]>);
}

// The response carries unitCount: how many units were created with it.
export function createItem(item: NewItem): Promise<Item & { unitCount: number }> {
  return fetch("/api/items", jsonRequest("POST", item)).then(asJson<Item & { unitCount: number }>);
}

export type ItemPatch = Partial<Pick<Item, "name" | "category" | "priceUnit" | "notes" | "photoUrl" | "skills" | "source" | "needsPriceReview" | "hidden" | "countsAgainstStock" | "maxPerDay" | "audience">> & {
  price?: string | number | null;
  // Block Y1: a pasted YouTube link; the server keeps only the video id.
  youtubeLink?: string | null;
};

export function updateItem(id: string, patch: ItemPatch): Promise<Item> {
  return fetch(`/api/items/${id}`, jsonRequest("PATCH", patch)).then(asJson<Item>);
}

// Bulk add: the file's text goes up as JSON; preview writes nothing.
export function previewBulkItems(csv: string): Promise<BulkPreview> {
  return fetch("/api/items/bulk/preview", jsonRequest("POST", { csv })).then(asJson<BulkPreview>);
}

export function importBulkItems(csv: string): Promise<BulkSummary> {
  return fetch("/api/items/bulk", jsonRequest("POST", { csv })).then(asJson<BulkSummary>);
}

// What deleting the item would touch: the packages that list it and the
// live bookings holding its units. Read only.
export function getItemUsage(id: string): Promise<ItemUsage> {
  return fetch(`/api/items/${id}/usage`).then(asJson<ItemUsage>);
}

// Refused (409) while any non-cancelled booking holds one of the item's
// units. Otherwise the item goes, every package loses it, and a published
// package left empty is set back to Draft; the result says which.
export function deleteItem(id: string): Promise<ItemDeleteResult> {
  return fetch(`/api/items/${id}`, jsonRequest("DELETE")).then(asJson<ItemDeleteResult>);
}

// The whole selection at once. usage is read only. The delete refuses
// (409, with the blocked items named) while any selected item is held by a
// live booking, and deletes nothing in that case.
export function getBulkItemUsage(itemIds: string[]): Promise<BulkItemUsage> {
  return fetch("/api/items/bulk-delete/usage", jsonRequest("POST", { itemIds })).then(asJson<BulkItemUsage>);
}

export function deleteItemsBulk(itemIds: string[]): Promise<BulkItemDeleteResult> {
  return fetch("/api/items/bulk-delete", jsonRequest("POST", { itemIds })).then(asJson<BulkItemDeleteResult>);
}

export function createAddonGroup(input: { itemId: string; name: string; required: boolean; selectMode?: "one" | "many"; maxSelect?: number | null }): Promise<AddonGroup> {
  return fetch("/api/addon-groups", jsonRequest("POST", input)).then(asJson<AddonGroup>);
}

export function updateAddonGroup(id: string, patch: { name?: string; required?: boolean; selectMode?: "one" | "many"; maxSelect?: number | null }): Promise<AddonGroup> {
  return fetch(`/api/addon-groups/${id}`, jsonRequest("PATCH", patch)).then(asJson<AddonGroup>);
}

export function deleteAddonGroup(id: string): Promise<{ ok: true }> {
  return fetch(`/api/addon-groups/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
}

// The option calls all answer with the whole group, options included.
export function createAddon(groupId: string, input: { name: string; priceDelta: string }): Promise<AddonGroup> {
  return fetch(`/api/addon-groups/${groupId}/addons`, jsonRequest("POST", input)).then(asJson<AddonGroup>);
}

export function updateAddon(groupId: string, addonId: string, patch: { name?: string; priceDelta?: string }): Promise<AddonGroup> {
  return fetch(`/api/addon-groups/${groupId}/addons/${addonId}`, jsonRequest("PATCH", patch)).then(asJson<AddonGroup>);
}

export function deleteAddon(groupId: string, addonId: string): Promise<AddonGroup> {
  return fetch(`/api/addon-groups/${groupId}/addons/${addonId}`, jsonRequest("DELETE")).then(asJson<AddonGroup>);
}

export function getLeads(): Promise<Lead[]> {
  return fetch("/api/leads").then(asJson<Lead[]>);
}

export function createLead(lead: NewLead): Promise<Lead> {
  return fetch("/api/leads", jsonRequest("POST", lead)).then(asJson<Lead>);
}

export function updateLead(id: string, patch: LeadPatch): Promise<Lead> {
  return fetch(`/api/leads/${id}`, jsonRequest("PATCH", patch)).then(asJson<Lead>);
}

// Sends one column's ids in display order; the server sets status and
// sortOrder for all of them. Returns that column, ordered.
export function reorderLeads(status: LeadStatus, ids: string[]): Promise<Lead[]> {
  return fetch("/api/leads/reorder", jsonRequest("PATCH", { status, ids })).then(asJson<Lead[]>);
}

export function getLeadActivity(leadId: string): Promise<LeadActivity[]> {
  return fetch(`/api/leads/${leadId}/activity`).then(asJson<LeadActivity[]>);
}

export function addLeadActivity(leadId: string, text: string): Promise<LeadActivity> {
  return fetch(`/api/leads/${leadId}/activity`, jsonRequest("POST", { text })).then(asJson<LeadActivity>);
}

export function getLeadStatuses(): Promise<LeadStatusRow[]> {
  return fetch("/api/lead-statuses").then(asJson<LeadStatusRow[]>);
}

export function createLeadStatus(name: string): Promise<LeadStatusRow> {
  return fetch("/api/lead-statuses", jsonRequest("POST", { name })).then(asJson<LeadStatusRow>);
}

export function renameLeadStatus(id: string, name: string): Promise<LeadStatusRow> {
  return fetch(`/api/lead-statuses/${id}`, jsonRequest("PATCH", { name })).then(asJson<LeadStatusRow>);
}

export function reorderLeadStatuses(ids: string[]): Promise<LeadStatusRow[]> {
  return fetch("/api/lead-statuses/reorder", jsonRequest("PATCH", { ids })).then(asJson<LeadStatusRow[]>);
}

export function deleteLeadStatus(id: string): Promise<{ ok: true }> {
  return fetch(`/api/lead-statuses/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
}

export function getUnits(): Promise<Unit[]> {
  return fetch("/api/units").then(asJson<Unit[]>);
}

export function createUnit(unit: NewUnit): Promise<Unit> {
  return fetch("/api/units", jsonRequest("POST", unit)).then(asJson<Unit>);
}

export function updateUnit(id: string, patch: UnitPatch): Promise<Unit> {
  return fetch(`/api/units/${id}`, jsonRequest("PATCH", patch)).then(asJson<Unit>);
}

// Refused (409) while a live booking holds the unit.
export function deleteUnit(id: string): Promise<{ ok: true }> {
  return fetch(`/api/units/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
}

export function createUnitsBulk(request: BulkUnitsRequest): Promise<BulkUnitsResult> {
  return fetch("/api/units/bulk", jsonRequest("POST", request)).then(asJson<BulkUnitsResult>);
}

export function getPackages(): Promise<Package[]> {
  return fetch("/api/packages").then(asJson<Package[]>);
}

// Always lands as Draft; publishing is a separate call.
export function createPackage(input: PackageInput): Promise<Package> {
  return fetch("/api/packages", jsonRequest("POST", input)).then(asJson<Package>);
}

export function updatePackage(id: string, input: Partial<PackageInput>): Promise<Package> {
  return fetch(`/api/packages/${id}`, jsonRequest("PATCH", input)).then(asJson<Package>);
}

export function publishPackage(id: string): Promise<Package> {
  return fetch(`/api/packages/${id}/publish`, jsonRequest("POST")).then(asJson<Package>);
}

export function unpublishPackage(id: string): Promise<Package> {
  return fetch(`/api/packages/${id}/unpublish`, jsonRequest("POST")).then(asJson<Package>);
}

// Claude's suggested search terms for a package, from its name, occasions
// and items. Nothing is saved; the admin edits and then saves the package.
export function suggestPackageKeywords(input: { name: string; occasions: string[]; itemNames: string[]; description?: string }): Promise<{ keywords: string[] }> {
  return fetch("/api/packages/suggest-keywords", jsonRequest("POST", input)).then(asJson<{ keywords: string[] }>);
}

export function deletePackage(id: string): Promise<{ ok: true }> {
  return fetch(`/api/packages/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
}

export function getBookings(): Promise<Booking[]> {
  return fetch("/api/bookings").then(asJson<Booking[]>);
}


// unitIds, when present, replaces the booking's whole unit set.
export function updateBooking(id: string, patch: BookingPatch): Promise<Booking> {
  return fetch(`/api/bookings/${id}`, jsonRequest("PATCH", patch)).then(asJson<Booking>);
}

// One more unit of an item for the booking's date; the server picks and
// locks a free one, or refuses with 409.
export function addBookingUnit(id: string, itemId: string): Promise<Booking> {
  return fetch(`/api/bookings/${id}/units`, jsonRequest("POST", { itemId })).then(asJson<Booking>);
}

export function removeBookingUnit(id: string, unitId: string): Promise<Booking> {
  return fetch(`/api/bookings/${id}/units/${unitId}`, jsonRequest("DELETE")).then(asJson<Booking>);
}

export function setBookingAddons(id: string, itemId: string, addonIds: string[]): Promise<Booking> {
  return fetch(`/api/bookings/${id}/addons`, jsonRequest("PUT", { itemId, addonIds })).then(asJson<Booking>);
}

export function getSkills(): Promise<SkillRow[]> {
  return fetch("/api/skills").then(asJson<SkillRow[]>);
}

export function createSkill(name: string): Promise<SkillRow> {
  return fetch("/api/skills", jsonRequest("POST", { name })).then(asJson<SkillRow>);
}

// A rename follows through to every item, crew member and gig holding it.
export function renameSkill(id: string, name: string): Promise<SkillRow> {
  return fetch(`/api/skills/${id}`, jsonRequest("PATCH", { name })).then(asJson<SkillRow>);
}

// Refused (409) while any item or crew member still lists the skill.
export function deleteSkill(id: string): Promise<{ ok: true }> {
  return fetch(`/api/skills/${id}`, jsonRequest("DELETE")).then(asJson<{ ok: true }>);
}

export function getCrew(): Promise<CrewMember[]> {
  return fetch("/api/crew").then(asJson<CrewMember[]>);
}

export function createCrewMember(input: CrewMemberInput): Promise<CrewMember> {
  return fetch("/api/crew", jsonRequest("POST", input)).then(asJson<CrewMember>);
}

export function updateCrewMember(id: string, patch: Partial<CrewMemberInput>): Promise<CrewMember> {
  return fetch(`/api/crew/${id}`, jsonRequest("PATCH", patch)).then(asJson<CrewMember>);
}

export function getGigs(status?: string): Promise<Gig[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return fetch(`/api/gigs${query}`).then(asJson<Gig[]>);
}

export function getGig(id: string): Promise<GigDetail> {
  return fetch(`/api/gigs/${id}`).then(asJson<GigDetail>);
}

export type InviteBody = {
  crewMemberIds: string[];
  payMin: number;
  payMax: number;
  deadlineAt: string;
  fields: { eventType?: string; guestCount?: number; startTime?: string; endTime?: string; town?: string; arrivalNotes?: string };
};
export type InviteResult = GigDetail & { offered: number; skipped: number; messages: { crewMemberId: string; offerId: string; status: string; error: string | null }[] };

// Invites crew to bid: sets the pay range and deadline, gives each person
// their own link and texts it.
export function inviteGigBids(gigId: string, body: InviteBody): Promise<InviteResult> {
  return fetch(`/api/gigs/${gigId}/offers`, jsonRequest("POST", body)).then(asJson<InviteResult>);
}

export function previewGigInvite(gigId: string, body: Omit<InviteBody, "crewMemberIds">): Promise<{ text: string; problem: string | null }> {
  return fetch(`/api/gigs/${gigId}/invite-preview`, jsonRequest("POST", body)).then(asJson<{ text: string; problem: string | null }>);
}

export function extendGigDeadline(gigId: string, deadlineAt: string): Promise<GigDetail> {
  return fetch(`/api/gigs/${gigId}/extend-deadline`, jsonRequest("POST", { deadlineAt })).then(asJson<GigDetail>);
}

export function updateGigDetails(gigId: string, patch: Record<string, string | number | null>): Promise<GigDetail> {
  return fetch(`/api/gigs/${gigId}`, jsonRequest("PATCH", patch)).then(asJson<GigDetail>);
}

export function getBidsSummary(): Promise<BidsSummaryRow[]> {
  return fetch("/api/gigs/bids/summary").then(asJson<BidsSummaryRow[]>);
}

export function updateGigOffer(gigId: string, offerId: string, status: "Accepted" | "Declined"): Promise<GigDetail> {
  return fetch(`/api/gigs/${gigId}/offers/${offerId}`, jsonRequest("PATCH", { status })).then(asJson<GigDetail>);
}

// Block FIX1: takes off an item that holds no unit.
export function removeBookingLine(id: string, lineId: string): Promise<Booking> {
  return fetch(`/api/bookings/${id}/lines/${lineId}`, jsonRequest("DELETE")).then(asJson<Booking>);
}

export function removeBookingGig(id: string, gigId: string): Promise<Booking> {
  return fetch(`/api/bookings/${id}/gigs/${gigId}`, jsonRequest("DELETE")).then(asJson<Booking>);
}

export function recommend(messages: AskGoMessage[], subOcc: string | null = null): Promise<RecommendResponse> {
  return fetch("/api/recommend", jsonRequest("POST", { subOcc, messages })).then(asJson<RecommendResponse>);
}

export function getSettings(): Promise<AccountSettings> {
  return fetch("/api/settings").then(asJson<AccountSettings>);
}

export function updateSettings(patch: Partial<AccountSettings> & { contractLogo?: string | null }): Promise<AccountSettings> {
  return fetch("/api/settings", jsonRequest("PATCH", patch)).then(asJson<AccountSettings>);
}

// The policy text and every version of it, newest first. Saving adds a
// version; the old ones stay.
export function getPolicy(): Promise<PolicyScreen> {
  return fetch("/api/settings/policy").then(asJson<PolicyScreen>);
}

// Block FIX1: the draft of the next policy version. Nothing here changes
// what customers see until activatePolicyDraft.
export function savePolicyDraft(text: string): Promise<{ saved: true }> {
  return fetch("/api/settings/policy/draft", jsonRequest("PUT", { text })).then(asJson<{ saved: true }>);
}
export function discardPolicyDraft(): Promise<{ discarded: true }> {
  return fetch("/api/settings/policy/draft", jsonRequest("DELETE")).then(asJson<{ discarded: true }>);
}
export function activatePolicyDraft(): Promise<{ created: boolean; version: PolicyVersionInfo }> {
  return fetch("/api/settings/policy/draft/activate", jsonRequest("POST")).then(asJson<{ created: boolean; version: PolicyVersionInfo }>);
}

export function savePolicy(text: string): Promise<{ created: boolean; version: { id: string; version: number; text: string; createdAt: string } }> {
  return fetch("/api/settings/policy", jsonRequest("POST", { text })).then(
    asJson<{ created: boolean; version: { id: string; version: number; text: string; createdAt: string } }>,
  );
}

export function getDesignRequests(status?: "Open" | "Converted" | "Dismissed"): Promise<DesignRequest[]> {
  return fetch(`/api/design-requests${status ? `?status=${status}` : ""}`).then(asJson<DesignRequest[]>);
}

export function updateDesignRequest(id: string, patch: { status?: "Open" | "Dismissed"; notes?: string | null; reason?: string; tellCustomer?: boolean }): Promise<DesignRequest> {
  return fetch(`/api/design-requests/${id}`, jsonRequest("PATCH", patch)).then(asJson<DesignRequest>);
}

// The same catalog the storefront browses for a date: only what can
// actually be booked that day, with the count that can be.
export async function getAvailableItems(date: string): Promise<AvailableItem[]> {
  const res = await fetch(`/api/items/public?date=${encodeURIComponent(date)}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body.items as AvailableItem[];
}

export function searchCustomers(q: string): Promise<CustomerMatch[]> {
  return fetch(`/api/customers?q=${encodeURIComponent(q)}`).then(asJson<CustomerMatch[]>);
}

// Block F3b: the Bookings list, one booking's summary, and what New booking's
// review step shows before anything is made.
export function getBookingsList(): Promise<BookingsList> {
  return fetch("/api/bookings/list").then(asJson<BookingsList>);
}
export function getBookingSummary(id: string): Promise<BookingSummary> {
  return fetch(`/api/bookings/${id}/summary`).then(asJson<BookingSummary>);
}
export function previewStaffBooking(body: { itemIds: string[]; packageId?: string; total: number | null; occasion?: string; converting?: boolean; address?: string }): Promise<StaffPreview> {
  return fetch("/api/bookings/staff/preview", jsonRequest("POST", body)).then(asJson<StaffPreview>);
}
export function checkStaffAddress(address: string): Promise<StaffAddressCheck> {
  return fetch("/api/bookings/staff/address-check", jsonRequest("POST", { address })).then(asJson<StaffAddressCheck>);
}

export function createStaffBooking(request: StaffBookingRequest): Promise<StaffBookingResult> {
  return fetch("/api/bookings/staff", jsonRequest("POST", request)).then(asJson<StaffBookingResult>);
}

// The send log. Filters: channel, a status (end it with * for a prefix,
// like skipped*), a booking or a crew member.
export function getMessages(filter: { channel?: "sms" | "email"; status?: string; journey?: string; bookingId?: string; leadId?: string; gigId?: string; crewMemberId?: string; limit?: number } = {}): Promise<MessageLogRow[]> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== "") q.set(k, String(v));
  return fetch(`/api/messages?${q}`).then(asJson<MessageLogRow[]>);
}

export function getMessageSummary(): Promise<MessageSummary> {
  return fetch("/api/messages/summary").then(asJson<MessageSummary>);
}

// Send by hand, whatever the automation is doing. "contract-link" texts a
// customer their signing link; "custom" texts exactly what was typed. The
// answer is the log row, so what happened (sent, skipped, failed) is shown.
export function sendMessage(target: MessageTarget, kind: "contract-link" | "custom", body?: string): Promise<MessageLogRow> {
  return fetch("/api/messages/send", jsonRequest("POST", { target, kind, body })).then(asJson<MessageLogRow>);
}

export function issueContract(bookingId: string): Promise<{ agreementId: string; signingToken: string; link: string; signed: boolean }> {
  return fetch("/api/contract-admin/issue", jsonRequest("POST", { bookingId })).then(asJson<{ agreementId: string; signingToken: string; link: string; signed: boolean }>);
}

export function getMessageTemplates(): Promise<{ tokens: TokenInfo[]; triggers: MessageTrigger[] }> {
  return fetch("/api/message-templates").then(asJson<{ tokens: TokenInfo[]; triggers: MessageTrigger[] }>);
}

export function saveMessageTemplate(key: string, channel: "sms" | "email", input: { subject?: string; body: string; enabled?: boolean }): Promise<{ ok: true }> {
  return fetch(`/api/message-templates/${key}/${channel}`, jsonRequest("PUT", input)).then(asJson<{ ok: true }>);
}

export function setMessageEnabled(key: string, channel: "sms" | "email", enabled: boolean): Promise<{ ok: true; enabled: boolean }> {
  return fetch(`/api/message-templates/${key}/${channel}`, jsonRequest("PATCH", { enabled })).then(asJson<{ ok: true; enabled: boolean }>);
}

export function resetMessageTemplate(key: string, channel: "sms" | "email"): Promise<{ ok: true; enabled: boolean; subject: string; body: string }> {
  return fetch(`/api/message-templates/${key}/${channel}`, jsonRequest("DELETE")).then(asJson<{ ok: true; enabled: boolean; subject: string; body: string }>);
}

export function previewMessageTemplate(key: string, input: { channel: "sms" | "email"; subject?: string; body: string }): Promise<TemplatePreview> {
  return fetch(`/api/message-templates/${key}/preview`, jsonRequest("POST", input)).then(asJson<TemplatePreview>);
}

// Read-only: which outside services are hooked up and what their last send
// did. Yes/no and a result only; no secrets.
export type IntegrationStatus = {
  automation: { last: { ranAt: string; source: string; summary: { counts?: Record<string, { sent: number; failed: number; blocked: number; skipped: number; due: number }> } } | null; needsAttention: number };
  texting: { configured: boolean; parts: { accountId: boolean; authToken: boolean; phoneNumber: boolean }; last: { status: string; createdAt: string; confirmation: string | null } | null };
  email: { configured: boolean; last: { status: string; createdAt: string; confirmation: string | null } | null };
  storefront: { urlSet: boolean };
  stripe: { configured: boolean; mode: "test" | "live" | null; parts: { secretKey: boolean; webhookSecret: boolean }; lastWebhookAt: string | null; lastError: string | null };
  // Block A9: today's lookups against the cap, and the last error.
  maps: { configured: boolean; todayLookups: number; dailyCap: number; lastError: string | null; lastErrorAt: string | null };
};

// Block A9: try an address against Google (owner only; counted and cached).
export type MapsCheck = { exact: boolean | null; cached: boolean; formattedAddress?: string; placeId?: string; lat?: number; lng?: number; reason?: string };
export function checkMapsAddress(address: string): Promise<MapsCheck> {
  return fetch("/api/integrations/maps/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) }).then(asJson<MapsCheck>);
}

// Block T1: payments and the delivery location on a booking.
export function getBookingPayments(bookingId: string): Promise<PaymentsView> {
  return fetch(`/api/bookings/${bookingId}/payments`).then(asJson<PaymentsView>);
}
export function recordPayment(bookingId: string, input: { kind: "retainer" | "balance" | "other"; amountCents: number; method: "cash" | "check" | "other"; note: string | null }): Promise<PaymentsView> {
  return fetch(`/api/bookings/${bookingId}/payments`, jsonRequest("POST", input)).then(asJson<PaymentsView>);
}
// Block F1: the pay link, the refund log, cancellation requests and the
// Overview money sections.
export function getPayLink(bookingId: string): Promise<PayLinkView> {
  return fetch(`/api/bookings/${bookingId}/pay-link`).then(asJson<PayLinkView>);
}
// A send that did not go answers 409 with the same view and the reason.
export async function sendPayLink(bookingId: string): Promise<PayLinkView & { sent: boolean; why: string | null }> {
  const res = await fetch(`/api/bookings/${bookingId}/pay-link/send`, jsonRequest("POST", {}));
  if (res.status === 409) return (await res.json()) as PayLinkView & { sent: boolean; why: string | null };
  return asJson<PayLinkView & { sent: boolean; why: string | null }>(res);
}
export function getRefunds(bookingId: string): Promise<{ refunds: RefundRecord[] }> {
  return fetch(`/api/bookings/${bookingId}/refunds`).then(asJson<{ refunds: RefundRecord[] }>);
}
export function addRefund(bookingId: string, input: { amountCents: number; refundedOn: string; method: string; note: string | null; cancellationRequestId?: string | null }): Promise<{ refunds: RefundRecord[] }> {
  return fetch(`/api/bookings/${bookingId}/refunds`, jsonRequest("POST", input)).then(asJson<{ refunds: RefundRecord[] }>);
}
export function getCancellationRequests(filter: { status?: string; leadId?: string; bookingId?: string } = {}): Promise<{ requests: CancellationRequestView[] }> {
  const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  return fetch(`/api/cancellation-requests${q ? `?${q}` : ""}`).then(asJson<{ requests: CancellationRequestView[] }>);
}
export function decideCancellationRequest(id: string, decision: "approve" | "decline", note: string | null): Promise<{ status: string; customerTold: boolean; request: CancellationRequestView }> {
  return fetch(`/api/cancellation-requests/${id}/${decision}`, jsonRequest("POST", { note })).then(asJson<{ status: string; customerTold: boolean; request: CancellationRequestView }>);
}
export function getMoneyOverview(): Promise<MoneyOverview> {
  return fetch("/api/money/overview").then(asJson<MoneyOverview>);
}
export type DeliveryPatch = { address?: string | null; setupLat?: number | null; setupLng?: number | null; setupNotes?: string | null; verified?: boolean };
export function updateDelivery(bookingId: string, patch: DeliveryPatch): Promise<{ ok: true }> {
  return fetch(`/api/bookings/${bookingId}/delivery`, jsonRequest("PATCH", patch)).then(asJson<{ ok: true }>);
}

export function getIntegrationStatus(): Promise<IntegrationStatus> {
  return fetch("/api/integrations/status").then(asJson<IntegrationStatus>);
}

export function getTimeline(kind: "lead" | "booking" | "gig", id: string): Promise<Timeline> {
  return fetch(`/api/automation/timeline?kind=${kind}&id=${encodeURIComponent(id)}`).then(asJson<Timeline>);
}

export function setAutomationPaused(kind: "lead" | "booking" | "gig", id: string, paused: boolean): Promise<{ paused: boolean }> {
  return fetch("/api/automation/pause", jsonRequest("PATCH", { kind, id, paused })).then(asJson<{ paused: boolean }>);
}

export function getLeadChips(): Promise<{ chips: Record<string, string> }> {
  return fetch("/api/automation/lead-chips").then(asJson<{ chips: Record<string, string> }>);
}

export function getUpcoming(): Promise<UpcomingView> {
  return fetch("/api/automation/upcoming").then(asJson<UpcomingView>);
}

export function runAutomationCheck(dryRun: boolean): Promise<RunResult> {
  return fetch("/api/automation/run", jsonRequest("POST", { dryRun })).then(asJson<RunResult>);
}

export function setSmsOptOut(phone: string, optedOut: boolean): Promise<{ optedOut: boolean }> {
  return fetch("/api/automation/opt-out", jsonRequest(optedOut ? "POST" : "DELETE", { phone })).then(asJson<{ optedOut: boolean }>);
}

// The GO contract's wording (versioned) and its service rows.
export function getContractTerms(): Promise<{ current: TermsVersionInfo; versions: TermsVersionInfo[] }> {
  return fetch("/api/settings/contract-terms").then(asJson<{ current: TermsVersionInfo; versions: TermsVersionInfo[] }>);
}

export function saveContractTerms(content: GoTermsContent): Promise<{ created: boolean; version: TermsVersionInfo }> {
  return fetch("/api/settings/contract-terms", jsonRequest("POST", { content })).then(asJson<{ created: boolean; version: TermsVersionInfo }>);
}

export function getServiceRows(): Promise<{ rows: ServiceRow[] }> {
  return fetch("/api/settings/contract-services").then(asJson<{ rows: ServiceRow[] }>);
}

export function saveServiceRows(rows: ServiceRowInput[]): Promise<{ rows: ServiceRow[] }> {
  return fetch("/api/settings/contract-services", jsonRequest("PUT", { rows })).then(asJson<{ rows: ServiceRow[] }>);
}

export function getContractStatus(bookingId: string): Promise<ContractStatusInfo> {
  return fetch(`/api/contract-admin/status/${bookingId}`).then(asJson<ContractStatusInfo>);
}

export function getGoogleCalendar(): Promise<GoogleCalendarInfo> {
  return fetch("/api/integrations/google").then(asJson<GoogleCalendarInfo>);
}

export function updateGoogleCalendar(patch: { calendarId?: string | null; invitesCalendarId?: string | null; sendInvites?: boolean; syncStage?: "Confirmed" | "Signed" }): Promise<GoogleCalendarInfo> {
  return fetch("/api/integrations/google", jsonRequest("PATCH", patch)).then(asJson<GoogleCalendarInfo>);
}

export function disconnectGoogle(): Promise<{ ok: true }> {
  return fetch("/api/integrations/google/disconnect", jsonRequest("POST")).then(asJson<{ ok: true }>);
}

export function syncGoogleNow(): Promise<NonNullable<GoogleCalendarInfo["lastSyncResult"]>> {
  return fetch("/api/integrations/google/sync", jsonRequest("POST")).then(asJson<NonNullable<GoogleCalendarInfo["lastSyncResult"]>>);
}

// Block A6: Home page photos. Uploads go one file per request as raw bytes.
export function getHeroSlides(): Promise<HeroSlide[]> {
  return fetch("/api/hero/admin").then(asJson<HeroSlide[]>);
}

export function uploadHeroSlide(file: File): Promise<HeroSlide> {
  return fetch(`/api/hero?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file }).then(asJson<HeroSlide>);
}

export function updateHeroSlide(id: string, patch: { altText?: string; active?: boolean }): Promise<HeroSlide[]> {
  return fetch(`/api/hero/${id}`, jsonRequest("PATCH", patch)).then(asJson<HeroSlide[]>);
}

export function moveHeroSlide(id: string, direction: "up" | "down"): Promise<HeroSlide[]> {
  return fetch(`/api/hero/${id}/move`, jsonRequest("POST", { direction })).then(asJson<HeroSlide[]>);
}

export function deleteHeroSlide(id: string): Promise<HeroSlide[]> {
  return fetch(`/api/hero/${id}`, jsonRequest("DELETE")).then(asJson<HeroSlide[]>);
}

// Block A10: the bell. Anything that changes read state says so, so the bell
// and the Notifications page stay in step.
export const NOTIFICATIONS_CHANGED = "notifications:changed";
const changed = <T,>(value: T) => {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return value;
};

export function getNotifications(opts: { page?: number; limit?: number; type?: string } = {}): Promise<NotificationList> {
  const q = new URLSearchParams();
  if (opts.page) q.set("page", String(opts.page));
  if (opts.limit) q.set("limit", String(opts.limit));
  if (opts.type) q.set("type", opts.type);
  const qs = q.toString();
  return fetch(`/api/notifications${qs ? `?${qs}` : ""}`).then(asJson<NotificationList>);
}

export function markNotificationRead(id: string): Promise<{ ok: boolean }> {
  return fetch(`/api/notifications/${encodeURIComponent(id)}/read`, jsonRequest("POST")).then(asJson<{ ok: boolean }>).then(changed);
}

export function markAllNotificationsRead(): Promise<{ marked: number }> {
  return fetch("/api/notifications/read-all", jsonRequest("POST")).then(asJson<{ marked: number }>).then(changed);
}

// Block A11: the wedding details panel.
export function getWeddingDetails(bookingId: string): Promise<WeddingStaffView> {
  return fetch(`/api/bookings/${bookingId}/wedding-details`).then(asJson<WeddingStaffView>);
}

export function unlockWeddingDetails(bookingId: string, reason: string): Promise<WeddingStaffView> {
  return fetch(`/api/bookings/${bookingId}/wedding-details/unlock`, jsonRequest("POST", { reason })).then(asJson<WeddingStaffView>);
}

export function setWeddingOverride(bookingId: string, weddingOverride: boolean | null): Promise<WeddingStaffView> {
  return fetch(`/api/bookings/${bookingId}/wedding`, jsonRequest("PATCH", { weddingOverride })).then(asJson<WeddingStaffView>);
}

export const weddingPrintUrl = (bookingId: string) => `/api/bookings/${bookingId}/wedding-details/print`;

// ---- Block F3a: the Leads inbox, the Today view and the lead actions ----------------
export function getInbox(): Promise<Inbox> {
  return fetch("/api/inbox").then(asJson<Inbox>);
}
export function getToday(): Promise<TodayView> {
  return fetch("/api/today").then(asJson<TodayView>);
}
export function getLeadDetail(id: string): Promise<LeadDetail> {
  return fetch(`/api/leads/${id}/detail`).then(asJson<LeadDetail>);
}
export function getDesignRequest(id: string): Promise<DesignRequest> {
  return fetch(`/api/design-requests/${id}`).then(asJson<DesignRequest>);
}
export function logLeadContact(id: string, kind: "call" | "text" | "email", note: string | null): Promise<{ movedTo: string | null }> {
  return fetch(`/api/leads/${id}/contact`, jsonRequest("POST", { kind, note })).then(asJson<{ movedTo: string | null }>);
}
export function sendLeadStoreLink(id: string): Promise<{ sent: string[]; movedTo: string | null }> {
  return fetch(`/api/leads/${id}/store-link`, jsonRequest("POST", {})).then(asJson<{ sent: string[]; movedTo: string | null }>);
}
export function setLeadFollowUp(id: string, date: string | null, note: string | null): Promise<{ followUpOn: string | null }> {
  return fetch(`/api/leads/${id}/follow-up`, jsonRequest("POST", { date, note })).then(asJson<{ followUpOn: string | null }>);
}
export function markLeadLost(id: string, reason: string, note: string | null): Promise<{ status: string }> {
  return fetch(`/api/leads/${id}/lost`, jsonRequest("POST", { reason, note })).then(asJson<{ status: string }>);
}
export function reopenLead(id: string): Promise<{ status: string }> {
  return fetch(`/api/leads/${id}/reopen`, jsonRequest("POST", {})).then(asJson<{ status: string }>);
}

// Block M1: the customer list download (Owners only). Counts for the screen;
// the file itself is a plain link to /api/contacts/export.csv.
export type ContactFilter = "all" | "booked" | "leads";
export type ContactSummary = { filter: ContactFilter; contacts: number; leftOut: { noEmail: number; optedOut: number }; sentence: string };
export const getContactSummary = (filter: ContactFilter): Promise<ContactSummary> => fetch(`/api/contacts/summary?filter=${filter}`).then(asJson<ContactSummary>);
export const contactsExportUrl = (filter: ContactFilter) => `/api/contacts/export.csv?filter=${filter}`;
