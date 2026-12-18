# S9 contract: what the storefront needs from Blocks F2 and F1

Sections 1 to 5 were written 2026-11-12 with admin Block F2. Sections 6 to 9 were added 2026-11-13 with admin Block F1 (the money path). Block F3a (2026-11-14) changed nothing the store calls; it added the pay link switch described in section 6 and one new email, the unpaid hold reminder: a signed-in customer who holds a date on a small rental and does not pay is emailed their pay link 1 and 3 days later. Block F3b (2026-11-15) added what the store's pay screen and portal asked for: policy acceptance on the pay link, the items and the balance due date in the pay link's data, the guest count and the policy state on a customer's bookings, and the outcome of a cancellation request (sections 10 to 13, all additive). Everything here is live on the admin API (`https://admin.thegoeventgroup.com`, and the old Railway address). Nothing in this file requires the storefront to change before it keeps working: every change is an added field or a new refusal with a plain sentence in `error`. The list under "What the storefront should build" is what makes the new behaviour visible to customers.

## 1. Review rules result

An order now goes to staff review only when its total is at or over an amount for its occasion group. Defaults: Wedding $5,000, Corporate $5,000, everything else $10,000. Under the amount the order checks out as normal, whatever the occasion. A $225 rental for a rehearsal dinner is now tier 1 and pays online.

The storefront still never decides this. It keeps reading `tier` from the two calls below.

### `POST /api/bookings/tier`

Request is unchanged. Send `occasion` as soon as the customer picks it (the answer can change from tier 1 or 2 to tier 3 and back as the cart changes).

Tier 3 answer (new field: `responseDays`):

```json
{
  "tier": 3,
  "reasons": ["threshold"],
  "total": 5400,
  "retainerPercent": 20,
  "retainerAmount": 1080,
  "policy": null,
  "contract": null,
  "quoteExpiresAt": null,
  "address": null,
  "responseDays": 3
}
```

- `reasons` is always `["threshold"]` for a review answer now. The old value `"occasion"` is no longer sent. Do not show `reasons` to the customer.
- `responseDays` is how many business days staff promise to make contact within. Use it in the copy: "We will contact you within 3 business days." It replaces the hardcoded "within one business day".
- Tier 1 and tier 2 answers are unchanged and do not carry `responseDays`.

### `POST /api/bookings/direct` when the order goes to review (HTTP 202)

```json
{
  "reviewRequired": true,
  "designRequestId": "cmw...",
  "status": "Open",
  "reasons": ["threshold"],
  "occasion": "Reception only",
  "eventDate": "2026-12-26",
  "total": 5400,
  "responseDays": 3,
  "message": "This one goes to our team first. Nothing is held yet; we'll be in touch to put it together with you."
}
```

New: `responseDays`. Everything the customer gave is now kept on the request: the picked place and full address, the setup pin, the setup notes, the "Same as my home address" tick and the guest count (see section 4). Keep sending the same body as for any hold, including `delivery`.

### `GET /api/settings/public`

One added field, so the promise can be shown before the hold:

```json
{ "requestResponseDays": 3 }
```

## 2. The customer's request list (new)

### `GET /api/customer/requests`

Signed-in customer only (same session cookie as My party; 401 without it). Newest first.

```json
{
  "responseDays": 3,
  "promise": "We will contact you within 3 business days.",
  "requests": [
    {
      "id": "cmw...",
      "status": "received",
      "statusLabel": "Received",
      "bookingId": null,
      "createdAt": "2026-11-12T15:04:11.000Z",
      "eventDate": "2026-12-26",
      "eventTime": "4 PM",
      "occasion": "Reception only",
      "address": "14 Maple Ln, Avon, CT 06001, USA",
      "mapsUrl": "https://www.google.com/maps/search/?api=1&query=41.810200,-72.830900&query_place_id=ChIJ...",
      "setupNotes": "Backyard, gate on the left",
      "guestCount": 120,
      "total": 5400,
      "package": null,
      "items": [{ "name": "Grand Tent", "quantity": 1 }],
      "addons": [{ "itemName": "Grand Tent", "groupName": "Sides", "addonName": "With walls" }],
      "promise": "We will contact you within 3 business days."
    }
  ]
}
```

`status` is one of four values. Show `statusLabel`, or your own words for each:

| `status` | `statusLabel` | Meaning | `bookingId` | `promise` |
|---|---|---|---|---|
| `received` | Received | Sent, nobody at GO has written on it yet | null | the sentence |
| `being-reviewed` | Being reviewed | Staff have started working on it | null | the sentence |
| `booked` | Turned into a booking | Staff made it a booking | the booking id; it is also in `GET /api/customer/bookings` | null |
| `closed` | Closed | Staff closed it. The reason is never sent | null | null |

Staff notes and the reason for closing never leave the server. `total` can be null. `mapsUrl`, `setupNotes`, `guestCount`, `eventTime`, `occasion`, `address` and `package` can each be null.

## 3. The phone error (new refusal)

The store must send a real US phone: ten digits (a leading `1` or `+1` is accepted and dropped), the area code and the exchange not starting with 0 or 1, and not one digit ten times. Punctuation and spaces are fine.

It is checked on:

- `POST /api/customer/signup`
- `PATCH /api/customer/me` (when `phone` is sent)
- `POST /api/bookings/direct` (the phone in the body, or the signed-in account's phone)

Refusal, HTTP 400:

```json
{
  "error": "Enter a 10 digit US phone number, like (860) 555-0142.",
  "reason": "phone-invalid",
  "field": "phone"
}
```

Show `error` in red under the phone field. On a hold from a signed-in customer the bad number is the one on their account: send them to "Your details" in My party to fix it, then let them hold again. Accounts made before this block can hold a number that now fails (for example `2222222222`).

New accounts store the phone as ten digits, and `customer.phone` comes back that way. Sign-in by phone accepts any spelling of the same number.

## 4. Guest count and the rest of the request

`POST /api/bookings/direct` already accepts `guestCount` (a whole number from 1 to 5000, or absent). It is now stored on a review request and carried onto the booking when staff convert it. The store does not ask for a guest count today; when it does, send it with the hold and the tier call:

```json
{ "itemIds": ["..."], "eventDate": "2026-12-26", "occasion": "Reception only", "guestCount": 120 }
```

A count that is not a whole number in range is refused as before: 400 with `reason: "guest-count-invalid"`.

For a review request the admin now keeps, from the same hold body: `delivery.placeId`, `delivery.components`, the address point, `delivery.setupLat` and `setupLng` (the dragged pin), `delivery.setupNotes`, `eventAddressSameAsHome` and `guestCount`.

## 5. Other changes the store can see

- **Crew gig page**, `GET /api/bids/:token`: when the crew member's bid is accepted the response now also has `setupNotes` (the customer's own words, or null), next to `arrivalNotes`.
- **"Talk to us instead"**, `POST /api/leads/concierge`: accepts optional `name`, `email` and `phone`, and uses the signed-in customer's details when the session cookie is sent. A lead is made only when there is at least one of the three. With none, the answer is HTTP 200 `{ "ok": true, "leadId": null }` and the customer should still be sent to Calendly. With one or more it is HTTP 201 `{ "ok": true, "leadId": "..." }` as before.
- **Ask GO**, `POST /api/recommend`: accepts the same optional `name`, `email` and `phone`, and reads the session cookie when sent (`credentials: "include"`). The response is unchanged. A chat with none of the three is not saved as a lead.
- **"We got your request" email and text** now say "a person will contact you within N business days" with the same N.
- **Converted requests**: staff turning a request into a booking no longer always sends a contract. Over $1,000 or with a crewed item the customer gets the contract link as before. At $1,000 or less with no crew the booking appears in My party at "Held" with "Pay your retainer", and since Block F1 the customer is texted and emailed their pay link with the amount (section 6).

## What the storefront should build

1. On Event details, replace "sends you a proposal" and "within one business day" with the promise built from `responseDays` (tier call) or `requestResponseDays` (public settings).
2. On the "In review" screen, show the same promise and a link to the request in My party.
3. In My party, a "Requests" list from `GET /api/customer/requests` with the four statuses, the items, date, address and setup notes. A `booked` request links to its booking.
4. Phone fields (sign-up, Your details): show the `phone-invalid` sentence under the field, and handle it at the hold.
5. Send `name`, `email` or `phone` with "Talk to us instead" and Ask GO when the customer is signed in or has typed them, with `credentials: "include"`.
6. On the crew gig page, show `setupNotes` when present.
7. Optional: a guest count field at checkout, sent as `guestCount`.

# Block F1: the money path

Everything below is live on the admin API. Two things change behaviour the storefront already uses and need a look before the next storefront release: the cancel call (section 7) and the stage of a paid small rental (section 8). The rest is new and additive.

## 6. The pay link

Every booking has one private pay link: `https://admin.thegoeventgroup.com/pay/<token>`. The token is unguessable and belongs to one booking, the same pattern as the contract link, so a customer with no account can use it. The admin sends it by text and email with the dollar amount:

- right after staff turn a request into a booking, or create a booking themselves (policy path: the pay link; contract path: the contract link first, saying the retainer amount);
- right after a contract is signed from a link or from My party with the retainer unpaid;
- as reminders 1, 3 and 7 days after the retainer was first asked for (the days are a setting);
- in every balance reminder, with the amount and the due date;
- whenever staff press "Send pay link" on a booking.

A contract signed at checkout is not sent a link that minute, because the pay step is the next screen. If the customer leaves without paying, the reminders carry the link.

### What the link does today (no storefront work needed)

`GET /pay/<token>` on the admin host looks at what is owed and sends the customer there:

| What is owed | Where the link goes |
|---|---|
| A contract booking, not signed yet | the signing page, `<store>/sign/<signingToken>` (works without an account) |
| The retainer | Stripe's own hosted payment page for the retainer amount |
| The balance (retainer paid) | Stripe's own hosted payment page for the balance |
| Nothing, or the booking is cancelled or finished | a plain page that says so, with a link to My party |

After paying, Stripe returns the customer to `/pay/<token>/done`, a plain admin page: "Payment received. Thank you." with a link to My party. Leaving Stripe without paying lands on `/pay/<token>/back`: "No payment was made", with the link again. These pages are plain on purpose and are not styled like the store.

### What the storefront should build: a pay screen at `<store>/pay/:token`

A store screen would let the customer see the booking, review the rental policy (policy path) and pay in the embedded form they already know from checkout. Since admin Block F3a there is a switch for this: Settings > Integrations > "Pay links open the storefront pay page", off by default. When the screen is deployed the owner turns it on, and every pay link in a new text or email is `<store>/pay/<token>` instead of the admin address. The admin address keeps working, so links already sent are not broken. The route must exist on the store before the switch is turned on. It needs two calls. Neither uses the session cookie.

#### `GET /api/pay/:token`

```json
{
  "step": "retainer",
  "amount": 45,
  "kind": "retainer",
  "stage": "Held",
  "eventDate": "2026-12-26",
  "customerFirstName": "Sarah",
  "total": 225,
  "paid": 0,
  "retainerPaid": false,
  "balancePaid": false,
  "contractLink": null,
  "policy": { "id": "cmw...", "version": 4, "text": "Cancellation and retainer policy ..." },
  "hasAccount": false
}
```

- `step` is one of `sign`, `retainer`, `balance`, `nothing`, `closed`.
  - `sign`: a contract booking that is not signed. `contractLink` is the signing page; send the customer there first. `amount` is the retainer they will owe after signing.
  - `retainer` or `balance`: `amount` is what to collect now, in dollars. Never compute it in the browser.
  - `nothing`: all paid up. `closed`: cancelled, released or finished.
- `policy` is the current rental policy for a booking with no contract (null for a contract booking, or when no policy text exists). Its numbers are already filled in (no `{{tokens}}` to merge); show `text` as it is. Show it above the pay button on the policy path: a booking staff made on the phone was agreed to out loud, and this is where the customer reads it.
- 404 `{ "error": "That pay link isn't known.", "reason": "not-found" }` for a wrong token.
- Nothing else about the booking is returned: no surname, phone, email, address or items.

#### `POST /api/pay/:token/session`

No body. Returns the same shape as `POST /api/customer/bookings/:id/payments/session`, for the embedded Stripe form:

```json
{ "clientSecret": "cs_test_..._secret_...", "sessionId": "cs_test_...", "amount": 45, "kind": "retainer" }
```

Refusals, HTTP 409: `{ "reason": "not-payable", "error": "Sign the contract first, then the retainer." }` and `{ "reason": "nothing-due", "error": "Nothing is due right now." }`. After the form reports completion, poll `GET /api/payments/status?sessionId=...` exactly as checkout does.

## 7. Cancellation requests (changed behaviour)

**A customer can no longer cancel a booking.** `POST /api/customer/bookings/:id/cancel` now asks GO to cancel it. The booking, its date and its items stay exactly as they were until staff approve or decline, and the customer is emailed the outcome. This applies to every booking, including contract bookings, which used to answer `call-go`.

### `GET /api/customer/bookings/:id/cancel` (new)

Call it when the customer opens "Cancel", to know what to show.

```json
{
  "paid": 45,
  "retainerPaid": true,
  "termsRequired": true,
  "terms": {
    "source": "policy",
    "title": "Cancellation and retainer policy",
    "text": "The retainer is 20% of the total and is non-refundable ..."
  },
  "pendingRequest": null
}
```

- `termsRequired` is true when anything has been paid. Show `terms.title` and `terms.text` in full with a checkbox ("I have read and accept these terms") before the customer can send the request.
- `terms.text` is finished wording: the policy's numbers are already filled in, so do not run it through the store's token merge.
- `terms.source` is `contract` when the text comes from the customer's own signed contract (its retainer and cancellation clauses), otherwise `policy` (the rental policy from Settings > Contract and policy). `terms` can be null when no text exists; the customer can still ask.
- `pendingRequest` is set when a request is already waiting: show "We're reviewing your request to cancel" instead of the form.
- 409 with a sentence in `error` for a booking that is already cancelled, released or finished.

### `POST /api/customer/bookings/:id/cancel`

Request:

```json
{ "reason": "We moved the party to another weekend", "acceptTerms": true }
```

- `reason` is optional text, up to 1000 characters. Ask for it; staff read it. Links are stripped.
- `acceptTerms` must be `true` when `termsRequired` was true. The admin records the time and the exact text accepted.

When terms are required and `acceptTerms` is missing, HTTP 409. Nothing is created:

```json
{
  "error": "A retainer has been paid on this booking. Read and accept the retainer terms to ask to cancel, or call or text GO.",
  "reason": "terms-required",
  "paid": 45,
  "terms": { "source": "policy", "title": "Cancellation and retainer policy", "text": "..." }
}
```

**The storefront as deployed today sends no body.** For an unpaid booking its Cancel button still "works", but the booking is not cancelled: it becomes a request. For a paid booking it now gets the 409 above. Update the screen before customers find this.

When the request is made, HTTP 202. The body is the customer booking as `GET /api/customer/bookings` returns it (unchanged, so the screen can redraw from it) plus:

```json
{
  "id": "cmw...",
  "stage": "Confirmed",
  "pendingRequest": { "type": "cancellation", "id": "cmx...", "status": "open", "requestedAt": "2026-11-13T15:04:11.000Z", "reason": "We moved the party to another weekend" },
  "cancellationRequested": true,
  "cancellationRequest": { "id": "cmx...", "status": "open", "requestedAt": "2026-11-13T15:04:11.000Z", "reason": "We moved the party to another weekend", "termsAccepted": true },
  "paid": 45,
  "terms": { "source": "policy", "title": "Cancellation and retainer policy", "text": "..." },
  "message": "We got your request to cancel. Your booking is still in place until our team reviews it, and we will email you with the outcome."
}
```

Asking again while one is open answers HTTP 200 with the same request. A booking already cancelled or released answers 200 with the booking, as before. A finished booking answers 409.

### What the customer sees afterwards

- While staff decide: the booking is unchanged and `pendingRequest` is set on it in `GET /api/customer/bookings`. Show "Cancellation requested, we're reviewing it" and hide Cancel, Reschedule and Change.
- Approved: the booking's `stage` becomes `Cancelled`, `pendingRequest` goes back to null, and the customer gets the "Cancellation approved" email.
- Declined: the booking is unchanged, `pendingRequest` goes back to null, and the customer gets the "Cancellation not approved" email asking them to call.
- The admin never refunds automatically. Do not promise a refund anywhere on this screen.

## 8. Booking states (changed behaviour)

`stage` on a customer booking is one of: `Held`, `Requested`, `Contract Sent`, `Signed`, `Retainer Paid`, `Confirmed`, `Completed`, `Cancelled`, `Released`.

What changed: **a small rental (tier 1, no contract) is now `Confirmed` the moment its retainer is paid.** It used to read `Retainer Paid` and never move on. The customer also gets the "Booking confirmed" text and email, and the calendar invite, at that moment.

| Booking | Before paying | After the retainer is paid |
|---|---|---|
| Tier 1 (rental policy) | `Held` | `Confirmed` (was `Retainer Paid`) |
| Tier 2, signed at checkout | `Requested` | `Confirmed` (unchanged) |
| Tier 2, contract sent by staff | `Requested`, then still `Requested` once signed | `Confirmed` (unchanged) |
| Any, cancelled by staff or an approved request | | `Cancelled` |
| Tier 1 hold that lapsed unpaid | `Released` | |

`Retainer Paid` can still appear, for a contract booking whose retainer staff recorded before the contract was signed. Treat it as "paid, waiting on the signature". A small rental paid before 2026-11-13 can also still read `Retainer Paid`.

A tier 1 booking, as `GET /api/customer/bookings` returns its Block T1 fields after paying:

```json
{
  "tier": 1,
  "stage": "Confirmed",
  "steps": [
    { "key": "retainer", "state": "done", "at": "2026-11-13T15:02:40.000Z" },
    { "key": "balance", "state": "next" }
  ],
  "contract": { "agreementId": "cmw...", "status": "none", "signedAt": null, "pdfUrl": null },
  "retainer": { "amount": 45, "paid": true, "paidAt": "2026-11-13T15:02:40.000Z", "payable": false },
  "balance": { "amount": 180, "dueDate": "2026-11-26", "paid": false, "payable": true },
  "rescheduleMode": "self",
  "pendingRequest": null
}
```

`pendingRequest` was always null before; it is now `{ "type": "cancellation", "id", "status": "open", "requestedAt", "reason" }` while a cancellation request waits.

The store's own promise, "We'll email you a secure payment link", is now kept: balance reminders carry the pay link, the amount and the due date.

## 9. What the storefront should build for Block F1

1. **Cancel becomes "Ask to cancel"** (section 7): call the GET, show the terms with a checkbox when `termsRequired`, ask for a reason, POST with `acceptTerms`, then show the pending state. This one is needed soon: today's Cancel button no longer cancels.
2. **Show `pendingRequest`** on a booking in My party and hide the self-serve actions while it is set.
3. **Treat `Confirmed` as the paid state for small rentals** (section 8). Anything keyed on `Retainer Paid` for tier 1 should also accept `Confirmed`.
4. **A pay screen at `/pay/:token`** (section 6), with the policy shown on the policy path and the embedded Stripe form. Until it exists the admin's plain pages do the job.
5. Optional: on the checkout "pay your retainer" step, say that a reminder with a payment link will follow if they leave.

# Block F3b: what the pay screen and the portal asked for

Four additions, all live on the admin API. Nothing was renamed or removed, and nothing here changes how a payment is taken, how an amount is worked out, or when a booking becomes `Confirmed`.

## 10. Policy acceptance on the pay link (new call)

A booking staff made by phone was agreed to out loud. The pay screen is where the customer reads the rental policy and accepts it themselves. When they tick the box, tell the admin:

### `POST /api/pay/:token/policy`

Request. Send the `id` of the policy the screen showed (from `GET /api/pay/:token`), so a policy saved in between is caught:

```json
{ "accept": true, "policyId": "cmw..." }
```

Recorded, HTTP 201:

```json
{ "policyAccepted": true, "policyAcceptedAt": "2026-11-15T15:04:11.000Z", "policyVersion": 4 }
```

- The admin stores the time, the policy version, and the exact text the customer saw (numbers filled in) on the booking. Staff then read "Policy accepted by customer on November 15, 2026, on the pay page (version 4)."
- The first acceptance stands. Calling again answers HTTP 200 with the same `policyAcceptedAt`; nothing is overwritten. No session cookie is used.
- It does not start a payment. Call `POST /api/pay/:token/session` afterwards as before. The admin does not refuse a payment because the box was not ticked: the store's screen is what requires the tick before showing the pay form.

Refusals:

| HTTP | `reason` | When |
|---|---|---|
| 400 | `accept-required` | `accept` was not `true`. Nothing is recorded. |
| 404 | `not-found` | The token is not known. |
| 409 | `policy-changed` | `policyId` is not the current policy. The body carries the current one as `policy: { id, version, text }`: show it and ask again. |
| 409 | `not-needed` | A contract booking. The contract is the agreement; there is no policy to accept. |
| 409 | `closed` | The booking is cancelled, released or finished. |
| 409 | `no-policy` | No policy text exists yet. |

```json
{ "error": "The policy was updated. Please read it again.", "reason": "policy-changed", "policy": { "id": "cmx...", "version": 5, "text": "Cancellation and retainer policy ..." } }
```

## 11. The pay link's data: policy state, items, balance due date

`GET /api/pay/:token` keeps every field in section 6 and adds the ones marked new:

```json
{
  "step": "retainer",
  "amount": 90,
  "kind": "retainer",
  "stage": "Held",
  "eventDate": "2026-12-26",
  "customerFirstName": "Sarah",
  "total": 450,
  "paid": 0,
  "retainerPaid": false,
  "balancePaid": false,
  "contractLink": null,
  "policy": { "id": "cmw...", "version": 4, "text": "Cancellation and retainer policy ..." },
  "hasAccount": false,

  "policyRequired": true,
  "policyAccepted": false,
  "policyAcceptedAt": null,
  "eventTime": "2 PM",
  "guestCount": 80,
  "package": null,
  "items": [
    { "name": "Portable Bar", "quantity": 2 },
    { "name": "Bartender", "quantity": 1 }
  ],
  "balance": 360,
  "balanceDueDate": "2026-12-12"
}
```

- `policyRequired` is false on a contract booking (and `policy` is null). When it is true and `policyAccepted` is false, show `policy.text` with the checkbox and call section 10 before the pay form.
- `policyAccepted` is true when the customer has accepted the policy themselves: on this pay screen, or with the checkbox at checkout in the store. A staff "customer agreed" tick does not count. `policyAcceptedAt` is the time, or null.
- Once accepted on the pay link, `policy` is the text and version they accepted, even if a newer policy has been saved since.
- `items` are the booking's lines, a name and a count. A service with crew (no physical unit) is a line too. `package` is the package name when the booking is a package, else null; `items` is still filled.
- `balance` is what is left after the retainer, in dollars (null when nothing is priced). `balanceDueDate` is `YYYY-MM-DD`, the event date less the balance due days setting (null when nothing is priced).
- `eventTime` and `guestCount` can be null. Still no surname, phone, email or address.

## 12. A customer's bookings: guest count and policy

Each booking in `GET /api/customer/bookings` (and every response that returns a customer booking) now also has:

```json
{
  "id": "cmw...",
  "tier": 1,
  "stage": "Held",
  "guestCount": 80,
  "policyRequired": true,
  "policyAccepted": true,
  "policyAcceptedAt": "2026-11-13T15:02:40.000Z"
}
```

- `guestCount` is a whole number or null.
- `policyRequired`, `policyAccepted` and `policyAcceptedAt` mean the same as in section 11. A booking the customer made in the store with the box ticked is `policyAccepted: true` from the start. A booking staff made for them is false until they accept on the pay link.

## 13. A customer's bookings: the outcome of a cancellation request

Each customer booking now carries `cancellation`: the newest request to cancel and what became of it. It is null when the customer never asked. The store no longer has to remember on the device that a request was sent.

Waiting on staff:

```json
{
  "id": "cmw...",
  "stage": "Confirmed",
  "pendingRequest": { "type": "cancellation", "id": "cmx...", "status": "open", "requestedAt": "2026-11-13T15:04:11.000Z", "reason": "We moved the party" },
  "cancellation": { "id": "cmx...", "status": "waiting", "requestedAt": "2026-11-13T15:04:11.000Z", "decidedAt": null, "reason": "We moved the party" }
}
```

Declined (the booking is unchanged):

```json
{
  "stage": "Confirmed",
  "pendingRequest": null,
  "cancellation": { "id": "cmx...", "status": "declined", "requestedAt": "2026-11-13T15:04:11.000Z", "decidedAt": "2026-11-14T14:30:00.000Z", "reason": "We moved the party" }
}
```

Approved (the booking is cancelled):

```json
{
  "stage": "Cancelled",
  "pendingRequest": null,
  "cancellation": { "id": "cmx...", "status": "approved", "requestedAt": "2026-11-13T15:04:11.000Z", "decidedAt": "2026-11-14T14:30:00.000Z", "reason": "We moved the party" }
}
```

- `status` is `waiting`, `approved` or `declined`. `decidedAt` is null while waiting.
- `reason` is the customer's own words. Staff notes on the decision never leave the server.
- When the customer asks again after a decline, `cancellation` is the new request (`waiting`).
- `pendingRequest` is unchanged from section 8 and is still set only while a request waits.

## 14. What the storefront should build for Block F3b

1. On the pay screen, when `policyRequired` is true and `policyAccepted` is false: show `policy.text` with a checkbox, call `POST /api/pay/:token/policy` with `policyId` when it is ticked, then show the pay form. On `policy-changed`, show the new text and ask again.
2. On the pay screen, show `items` (or `package`), `eventTime`, `guestCount`, and the balance with `balanceDueDate`.
3. In My party, show `guestCount`, and "Policy accepted" from `policyAccepted`.
4. In My party, show the cancellation outcome from `cancellation.status` and its dates, and drop the device memory of a sent request.

# Block G1: Ask GO suggested replies

Live on the admin API. Additive: `POST /api/recommend` keeps every field it had and gains one. Nothing about how Ask GO picks items or prices changed.

## 15. `suggestions` on every Ask GO reply

**The field to read is `suggestions`**, an array of strings at the top level of every `POST /api/recommend` response. Each string is a short reply the customer can tap to send as their next message. They are written by the same model call that writes `message`, from the conversation so far, so there is no extra request and no extra wait.

A reply that asks a question (`ready: false`). The suggestions are answers to that question:

```json
{
  "ready": false,
  "message": "Nice, 20 for a bachelor party. What's the budget you're working with?",
  "suggestConcierge": false,
  "suggestions": ["Under $1,000", "$1,000 to $2,500", "$2,500 and up", "Not sure yet"]
}
```

A reply that recommends items (`ready: true`). The suggestions are next moves for that party and that lineup:

```json
{
  "ready": true,
  "message": "A bar, a cigar lounge and lawn games cover 20 guys for the afternoon, right around $1,800.",
  "items": [{ "id": "cmw...", "name": "6 ft Portable Bar", "category": "Bar and Cigar", "price": 225 }],
  "total": 1810,
  "suggestConcierge": false,
  "suggestions": ["Add a DJ", "Keep it under $1,500", "Make it for 30", "Looks good, book it"]
}
```

Rules the store can rely on:

- `suggestions` is always present and always an array. It holds 2 to 4 strings, or it is empty.
- **Empty means show no buttons.** It is empty when the model sent none, sent something malformed, or fewer than two survived the checks; and on the replies that make no model call (`limit: "conversation"`, `limit: "daily-cap"`, an empty catalog). The admin never falls back to fixed text, and the store must not either: remove the three hardcoded buttons.
- Each string is 6 words or fewer, plain text, with no punctuation at the end and no emoji. Show it as it is and send it back as it is: tapping one appends `{ "role": "user", "content": "<the string>" }` to `messages` and posts the conversation again, exactly as if the customer had typed it.
- They fit the occasion and the audience in the conversation. An adult party (a bachelor party, a 40th, a wedding) never gets a line about kids or parents, and a kids party never gets an adult-only one. The admin checks this after the model as well.
- The suggestions belong to the reply they came with. When a new reply arrives, replace them; do not keep the old ones.
- "Looks good, book it" is a message like any other. If the store would rather take the customer to the cart on that tap, match on the lineup being shown (`ready: true`), not on the wording.

## 16. Opening lines before the customer has typed (new call)

### `GET /api/recommend/starters`

No body, no cookie, no bot fields, and no model call. Optional `?occasion=` with the kind the customer picked on the store (`Kids party`, `Adult party`, `Wedding`, `Corporate`) puts that kind first.

```json
{ "suggestions": ["Backyard birthday for 20 kids", "40th birthday for 40 guests", "Company picnic for 100", "Wedding reception for 120"] }
```

- Always four strings, one for each kind of party GO does, so the empty chat never reads as a kids party only. They change from day to day and may be cached for a few minutes (`Cache-Control: public, max-age=300`).
- The same field name, `suggestions`, and the same handling: tapping one sends it as the customer's first message. Each names an occasion and a guest count, so the first reply usually goes straight to the budget question.
- If the call fails, show no buttons.

## 17. What the storefront should build for Block G1

1. Delete the three hardcoded suggestion buttons under the Ask GO chat.
2. After every reply, draw one button per string in that reply's `suggestions`. Draw none when it is empty.
3. Before the first message, draw the buttons from `GET /api/recommend/starters`.
4. A tap sends the string as the customer's next message.

# Block FIX1: one pricing rule, quantities, the cart sent to Ask GO, and the numbers to read

Live on the admin API. Additive: every existing call keeps working. What changes is that the admin now prices per-guest items by the guest count and holds the quantity the store asks for. Fixes `docs/BUGS-AUDIT.md` items 1, 2, 3 and 5.

## 18. Quantities and the guest count on price checks, holds and requests

`POST /api/bookings/tier` and `POST /api/bookings/direct` (a hold, or a request when the order goes to review) accept two more fields:

```json
{
  "itemIds": ["chair-id", "spread-id", "tent-id"],
  "quantities": { "chair-id": 40 },
  "guestCount": 100,
  "eventDate": "2026-12-26"
}
```

- `quantities` is `{ [itemId]: number }`, a whole number from 1 to 50, for items in `itemIds`. Missing means one. Send the quantity the drawer shows; until now it was never sent, so a customer saw 3 times the price and was held and charged for 1.
- `guestCount` is a whole number from 1 to 5000. **It is required whenever the cart has an item billed per guest** (`priceUnit` "per guest").
- An item billed per guest costs its price times `guestCount`. Its quantity is ignored (it is one line). Anything else costs its price times its quantity. A package keeps its own price. An option's price change counts as many times as its item.

The tier answer now says how each line was priced. Show these figures, not the store's own sum:

```json
{
  "tier": 1,
  "total": 6176,
  "guestCount": 100,
  "lines": [
    { "itemId": "chair-id", "name": "Gold Chiavari Chair", "perGuest": false, "quantity": 40, "guests": null, "unitPrice": 8, "lineTotal": 320 },
    { "itemId": "spread-id", "name": "Mediterranean Spread", "perGuest": true, "quantity": 1, "guests": 100, "unitPrice": 58.56, "lineTotal": 5856 }
  ],
  "retainerPercent": 30,
  "retainerAmount": 1852.8,
  "policy": { "version": 4, "text": "GO Event Group, Booking & Cancellation Policy ... A retainer of 30% of your total ..." }
}
```

- `policy.text` now comes with its numbers already filled in from Settings. Show it as it is.
- A review request keeps each line's pricing in its cart (`perGuest`, `guests`, `lineTotal`), so staff see the same figures.
- Per-guest catering no longer holds a unit by default. Any number of parties can book it on the same day, up to an optional daily maximum. In `GET /api/items/public?date=` such an item shows `freeUnits: 999` when it has no maximum, or the places left that day. The store should not show a quantity control for a per-guest item.

## 19. The guest count error, and the other new refusals

Missing guest count, HTTP 400:

```json
{ "error": "Tell us how many guests, so we can price Mediterranean Spread. It is priced per guest.", "reason": "guest-count-required", "field": "guestCount" }
```

Show `error` under the guest count field and ask for it before checkout. A per-guest package still answers its own reasons (`guest-count-range`, `guest-count-invalid`).

Not enough units for the quantity asked, HTTP 409:

```json
{ "error": "Not enough free that date: only 7 of Gold Chiavari Chair are free (you asked for 8). Nothing was booked.", "reason": "unavailable", "unavailable": ["Gold Chiavari Chair"], "short": [{ "name": "Gold Chiavari Chair", "asked": 8, "free": 7 }] }
```

A per-guest item that has reached its daily maximum, HTTP 409:

```json
{ "error": "Mediterranean Spread is fully booked that day, so nothing was booked. Drop it or try another date.", "reason": "unavailable", "unavailable": ["Mediterranean Spread"] }
```

A bad quantity, HTTP 400: `{ "error": "each quantity must be a whole number from 1 to 50", "reason": "quantity-invalid", "field": "quantities" }`.

## 20. The item limit

A hold or a price check can now carry up to **40** different items (a setting, Booking rules, "Most items in one booking"; it can be set up to 50). Above it, HTTP 400:

```json
{ "error": "A booking can have up to 40 items. Remove some, or call or text us and we'll put it together with you.", "reason": "too-many-items", "max": 40 }
```

Read the number from `GET /api/settings/public` (`maxItemsPerBooking`) and stop the customer adding more, rather than letting the hold refuse. A refusal like this (any 400 before a hold is tried, and 401 account-required) no longer counts against the five holds an hour; only real attempts do.

## 21. Ask GO with the cart: the cart sent, and `cartAction` in the reply

Send the cart the customer has now, and the guest count when known, with every Ask GO message:

```json
{
  "messages": [{ "role": "user", "content": "Backyard grad party for 60, about $5000" }, { "role": "assistant", "content": "Here's a lineup for 60." }, { "role": "user", "content": "what if it rains" }],
  "subOcc": null,
  "cart": [{ "itemId": "spread-id" }, { "itemId": "chair-id", "quantity": 40 }],
  "guestCount": 60
}
```

Every reply now says what it did to the cart in `cartAction`: `none`, `add`, `remove` or `replace`.

A question (delivery, space, power, rain, prices, policies). The cart is unchanged and no items are sent:

```json
{ "ready": false, "message": "If rain is in the forecast you can move the date for free until the crew leaves.", "cartAction": "none", "guestCount": 60, "occasion": "Graduation", "suggestConcierge": false, "suggestions": ["Does it need power", "Looks good, book it"] }
```

A change the customer asked for:

```json
{
  "ready": true,
  "message": "Added a snow cone station, still inside your budget.",
  "cartAction": "add",
  "items": [{ "id": "spread-id", "name": "Mediterranean Spread", "priceUnit": "per guest", "price": 58.56, "quantity": 1 }, { "id": "chair-id", "quantity": 40 }, { "id": "snow-id", "quantity": 1 }],
  "added": ["snow-id"],
  "removed": [],
  "total": 3868.6,
  "guestCount": 60,
  "occasion": "Graduation",
  "suggestConcierge": false,
  "suggestions": ["Keep it under $3,500", "Looks good, book it"]
}
```

- On `none`, keep the cart exactly as it is and draw no cart card. On `add`, `remove` or `replace`, `items` is the **whole cart after the change** (so replacing the cart with `items` is always right), and `added` and `removed` say what changed.
- `ready` is now true only when the reply changes the cart. A store that still replaces its cart whenever `ready` is true keeps working.
- `total` follows the pricing rule, per-guest items times `guestCount`. When the cart has a per-guest item and no guest count is known yet, the reply has `guestCountNeeded: true` and `total` leaves those items out.
- `occasion` is what the customer's own messages describe. Use it for "Talk to us instead", not the occasion remembered from an earlier screen.
- The admin also refuses to change a cart on a reply to a question, even if the model tries.

## 22. "Talk to us instead" from Ask GO: send the chat

`POST /api/leads/concierge` accepts the Ask GO messages, so the lead gets the occasion the customer wrote about:

```json
{ "source": "ask_go", "occasion": "Team building", "itemOrPackage": "Snack Station", "email": "pat@example.com", "messages": [{ "role": "user", "content": "Graduation party for 60 in the backyard" }] }
```

When the occasion sent disagrees with the conversation, the conversation wins; staff see both on the lead. Without `messages` the admin reads the customer's recent Ask GO lead, if there is one. The body may now be up to 32 KB.

## 23. The numbers to read, never to type

The store must not hardcode a percent or a day count. Read them from `GET /api/settings/public`:

```json
{
  "retainerPercent": 30,
  "depositPercentage": 30,
  "smallRentalCollects": "retainer",
  "balanceDueDays": 30,
  "cancellationWindowDays": 30,
  "rescheduleFeePercent": 20,
  "maxItemsPerBooking": 40,
  "policy": { "id": "cmw...", "version": 4, "text": "... A retainer of {{retainerPercent}}% ...", "updatedAt": "..." },
  "policyFilled": "... A retainer of 30% ..."
}
```

- Show `policyFilled`, or the `policy.text` from a tier answer or a pay link: all three are filled in from Settings at that moment.
- "Due today to hold the date" is the tier answer's `retainerAmount` and `retainerPercent` (100 when `smallRentalCollects` is `full`), never 20% typed into the store.
- Text a customer already accepted (at checkout, on the pay page, in a signed contract, in the cancellation terms they saw) is kept as they saw it. The admin returns that stored text, not today's.

## 24. What the storefront should build for Block FIX1

1. Send `quantities` and `guestCount` on every tier call and hold. Ask for the guest count as soon as a per-guest item is in the cart, and show `guest-count-required` under the field.
2. Show line totals and the total from the tier answer's `lines`. Drop the quantity control for per-guest items.
3. Stop the cart at `maxItemsPerBooking`.
4. Send `cart` and `guestCount` with every Ask GO message, keep the cart on `cartAction: "none"`, and store each reply's own count and total on that message so an old card never redraws.
5. Send the Ask GO `messages` (or the reply's `occasion`) with "Talk to us instead" from Ask GO.
6. Replace every hardcoded percent and day count with the values in section 23.

## 25. Line prices on My party, the pay link and requests (Block FIX1b)

Every place the store shows a customer's items now carries one line per item with how it is priced. The store should read these and never work a price out itself.

The line shape, the same in all three places:

| Field | Meaning |
|---|---|
| `itemId` | the item, or null on a line whose item was deleted |
| `name` | the item's name as booked |
| `kind` | `"per guest"`, `"per 10 guests"`, `"each"`, `"per day"`, `"per event"` (or the item's own unit), or `"in package"` |
| `perGuest` | true on a per-guest line |
| `quantity` | the number the unit price is multiplied by: the guest count on a per-guest line (100, never 1), else how many |
| `guests` | the guest count on a per-guest line, else null |
| `unitPrice` | the price of one, or null inside a package |
| `optionsTotal` | what the chosen options add to the line, 0 when none |
| `lineTotal` | `unitPrice` x `quantity` + `optionsTotal`, or null inside a package |

Show "100 guests x $58.56" when `perGuest` is true, "3 x $8.00" otherwise, and `lineTotal` on the right. Inside a package show the item name only; the package price is the booking total.

### My party: `GET /api/customer/bookings` and `GET /api/customer/bookings/:id`

Each booking gains `lines`. Items that hold no unit (per-guest catering since FIX1) are included.

```json
{
  "id": "cmx...",
  "total": 5880,
  "guestCount": 100,
  "lines": [
    { "itemId": "cma...", "name": "Mediterranean Spread", "kind": "per guest", "perGuest": true, "quantity": 100, "guests": 100, "unitPrice": 58.56, "optionsTotal": 0, "lineTotal": 5856 },
    { "itemId": "cmb...", "name": "Gold Chair", "kind": "each", "perGuest": false, "quantity": 3, "guests": null, "unitPrice": 8, "optionsTotal": 0, "lineTotal": 24 }
  ]
}
```

The older `units` and `addons` lists on a booking are unchanged; read `lines` for prices.

### The pay link: `GET /api/pay/:token`

`items` is now the same line shape (it used to be name and quantity only, with a per-guest item as quantity 1).

```json
{
  "total": 5880,
  "items": [
    { "itemId": "cma...", "name": "Mediterranean Spread", "kind": "per guest", "perGuest": true, "quantity": 100, "guests": 100, "unitPrice": 58.56, "optionsTotal": 0, "lineTotal": 5856 },
    { "itemId": "cmb...", "name": "Gold Chair", "kind": "each", "perGuest": false, "quantity": 3, "guests": null, "unitPrice": 8, "optionsTotal": 0, "lineTotal": 24 }
  ]
}
```

`items[].name` and `items[].quantity` are still there, so a store that reads only those keeps working, now with the right quantity.

### Requests: `GET /api/customer/requests`

Each request's `items` is the same line shape, and `total` is the request total.

```json
{
  "requests": [
    {
      "id": "cmr...",
      "total": 11842.4,
      "guestCount": 40,
      "items": [
        { "itemId": "cmt...", "name": "Grand Tent", "kind": "per day", "perGuest": false, "quantity": 1, "guests": null, "unitPrice": 9500, "optionsTotal": 0, "lineTotal": 9500 },
        { "itemId": "cma...", "name": "Mediterranean Spread", "kind": "per guest", "perGuest": true, "quantity": 40, "guests": 40, "unitPrice": 58.56, "optionsTotal": 0, "lineTotal": 2342.4 }
      ]
    }
  ]
}
```

### The retainer figure in messages and the older contract

`{{depositAmount}}` in a text or email, and the retainer line of the older (non GO) contract, now show what the booking actually owes, from the same figure the pay link charges:

- "Collect in full" for small rentals: the whole total ("Payment in full: $5,880.00" on the older contract).
- A signed contract: the retainer in that contract, even if the percent in Settings has changed since.
- Otherwise: the total x the retainer percent, as before.

On a request (no booking yet) it is still the total x the percent. Nothing for the store to change here; it is listed so the store and the messages agree.

## 26. YouTube video on an item (Block Y1)

Staff can paste a YouTube link on an item (Inventory > Items). The admin keeps only the video id and returns it on every public item shape as `youtubeVideoId`: a string of 11 characters, or `null` when the item has no video.

### The catalog: `GET /api/items/public`

```json
{
  "items": [
    {
      "id": "cma...",
      "name": "360 Photo Booth",
      "category": "Entertainment",
      "price": 650,
      "priceUnit": "per event",
      "description": "A spinning video platform with an attendant.",
      "photoUrl": "https://...",
      "youtubeVideoId": "dQw4w9WgXcQ",
      "hasUnits": true,
      "addonGroups": []
    },
    {
      "id": "cmb...",
      "name": "Gold Chair",
      "category": "Seating",
      "price": 8,
      "priceUnit": "each",
      "description": null,
      "photoUrl": null,
      "youtubeVideoId": null,
      "hasUnits": true,
      "addonGroups": []
    }
  ]
}
```

The same field is on each item line of `GET /api/packages/public` (`packages[].items[].youtubeVideoId`) and on the items in an Ask GO reply (`POST /api/recommend`, `items[].youtubeVideoId`).

### What the store should do

- Show the video under the item only when `youtubeVideoId` is not null.
- Build the player address from the id, never from anything typed: `https://www.youtube-nocookie.com/embed/<youtubeVideoId>` (or `https://www.youtube.com/embed/<youtubeVideoId>`). The id is only letters, digits, `-` and `_`, so it is safe to put in the address as is.
- A thumbnail without loading the player: `https://i.ytimg.com/vi/<youtubeVideoId>/hqdefault.jpg`.
- A hidden item is not in any of these responses, so its video is never shown.

### What the admin accepts

`youtube.com/watch?v=<id>`, `youtu.be/<id>` and `youtube.com/shorts/<id>`, with or without `https://`, `www.` or `m.`, and with anything extra after it (a start time, a share code), which is dropped. Anything else (another site, a channel, a playlist, an embed link) is refused and nothing is saved. The store never sends this field.

## 27. The delivery area (Block LAUNCH1)

GO delivers within a radius (Settings > Booking rules > Delivery area: 60 miles from the center of ZIP 06032 by default), measured in a straight line to the EVENT address, never the customer's home. 60.0 miles is inside. Only the address as Google found it is measured; coordinates the store sends are never used for this.

### The price check: `POST /api/bookings/tier`

Every answer now carries `deliveryArea` when the request had an event address (`placeId` or `address`), else `null`.

Inside:

```json
{
  "tier": 1,
  "reasons": [],
  "total": 400,
  "deliveryArea": { "status": "inside", "outside": false, "miles": 59, "radiusMiles": 60, "message": null }
}
```

Outside: tier 3 with reason `outside-area`, so the store sends a request and asks for no payment.

```json
{
  "tier": 3,
  "reasons": ["outside-area"],
  "total": 400,
  "responseDays": 3,
  "deliveryArea": {
    "status": "outside",
    "outside": true,
    "miles": 61,
    "radiusMiles": 60,
    "message": "It looks like you're outside of our delivery radius, but we have your party and would love to connect you with one of our partners in your area. Can you please reach out to us at (413) 391-4635?"
  }
}
```

`status: "unknown"` (with `miles: null`) means the distance could not be measured (Google could not be reached, or the address was not exact). Checkout goes on as normal and staff are told; the store shows nothing special.

What the store should do:

- When `deliveryArea.outside` is true, show `deliveryArea.message` under the address with the phone number as a `tel:` link, and make the button "Send request" (the tier 3 path). No payment step.
- A new address clears the tier; always take the latest answer.
- `miles` is for display only. Never decide inside or outside in the store.

### The hold: `POST /api/bookings/direct`

An outside order never becomes a booking. The answer is the request answer with the reason and the owner's message:

```json
{
  "reviewRequired": true,
  "designRequestId": "cmr...",
  "status": "Open",
  "reasons": ["outside-area"],
  "eventDate": "2027-02-14",
  "total": 400,
  "responseDays": 3,
  "deliveryArea": { "status": "outside", "outside": true, "miles": 61, "radiusMiles": 60, "message": "It looks like you're outside of our delivery radius, ... at (413) 391-4635?" },
  "message": "It looks like you're outside of our delivery radius, ... at (413) 391-4635?"
}
```

If an outside order is over the review amount too, `reasons` is `["outside-area", "threshold"]`.

### My party: `GET /api/customer/requests`

Each request gains three fields:

```json
{
  "id": "cmr...",
  "status": "received",
  "statusLabel": "Received",
  "outsideArea": true,
  "deliveryMiles": 61,
  "outsideAreaMessage": "It looks like you're outside of our delivery radius, ... at (413) 391-4635?"
}
```

Show `outsideAreaMessage` (with the number tappable) in place of the usual response promise when `outsideArea` is true. Staff can still turn it into a booking; it then shows as a normal booking with its pay link.

### The pay link: `POST /api/pay/:token/session`

A booking the customer made in the store is paid only while its event is inside the area (it can change if the radius is made smaller). Otherwise:

```json
{ "error": "It looks like you're outside of our delivery radius, ... at (413) 391-4635?", "reason": "outside-area", "deliveryArea": { "status": "outside", "outside": true, "miles": 55, "radiusMiles": 50, "message": "..." } }
```

with status 409. Show `error` with the phone tappable. Bookings staff made or converted are never stopped.

### Ask GO: `POST /api/recommend`

Optional: send the event address with an Ask GO message (`placeId`, or `address` text). The reply then carries `deliveryArea` in the same shape, and Ask GO tells the customer the owner's message when the event is outside. Without an address Ask GO says nothing about distance; checkout checks it.

## 28. Ask GO changes (Block LAUNCH1)

- **Adding works.** An add asked as a question ("What about a photo booth?") changes the cart. Questions about rain, delivery, setup, space, power, timing, payment, prices or policies never change it. When the admin undoes a change the model tried, the reply says the cart stayed the same (`cartAction: "none"`); it never claims a change that did not happen.
- **Follow-up questions.** Before the first lineup Ask GO asks up to three short questions, one per turn, about what is still unknown (the guest of honor's age, guest count, budget, date, indoor or outdoor, yard surface). Expect several `ready: false` replies before the first cart.
- **Longer conversations.** Up to 30 messages (15 from the customer) before the friendly end (`limit: "conversation"`).
- **Ages.** Items carry an audience. For a kids party nothing Adults only is offered; for a child under 13 only Kids and All ages items. Nothing changes in the reply shape.

## 29. Ask GO suggests, the customer decides (Block LAUNCH2)

Ask GO no longer puts items in the cart on its own. It OFFERS them, and the customer's next message, or your Add buttons, decide. This replaces the "adding works" note in section 28: a question like "What about a photo booth?" now gets an offer, not an add.

- **Offers.** A question ("What about a photo booth?", "Do you have cartoon inflatables?", "What bar options do you have?") or an idea of Ask GO's own comes back as `offer`: up to 4 items (`kind` "single" or "choice"), each with a short reason, and `cartAction: "none"`.
- **The first lineup** after the follow-up questions is an offer too: `kind: "lineup"`, up to 20 items.
- **The cart changes only** when the customer says yes to an offer (or picks items from it), plainly asks to add a specific thing ("add a slide", "put the slide in"), or asks to remove something. Logistics questions never change it.
- **Ages and dates.** Offers follow the Audience rules (section 28), and when you send `eventDate`, only items free that day are offered.

### The reply: `POST /api/recommend`

Every reply now carries `offer` (an object or `null`) and `offerAnswer` (what the server read about the previous offer: `"accepted"`, `"declined"`, `"unclear"` or `null`).

An offer of one item:

```json
{
  "ready": false,
  "message": "A photo booth would be a hit with this crowd. Want me to add it?",
  "cartAction": "none",
  "offerAnswer": null,
  "offer": {
    "id": "eyJrIjoic2luZ2xlIiwiaSI6WyJjbXAuLi4iXSwiciI6WyJHdWVzdHMuLi4iXSwidCI6MTc5N30.d8Qm3kX2Lp9...",
    "kind": "single",
    "question": "Want me to add it?",
    "items": [
      { "id": "cmp...", "name": "Photo Booth", "price": 400, "priceUnit": "per event", "photoUrl": "https://...", "reason": "Guests leave with prints and it fills the quiet stretch after dinner." }
    ],
    "total": 400
  },
  "suggestions": ["Yes, add it", "Something else"],
  "guestCount": 40,
  "occasion": "Graduation"
}
```

A choice (`kind: "choice"`, 2 to 4 items, `question: "Would any of these work for your party?"`) and a lineup (`kind: "lineup"`, up to 20 items, `question: "Want me to add these to your cart?"`) have the same shape. `offer.total` is what the offered items cost together by the one pricing rule (`null`, with `guestCountNeeded: true`, when a per-guest item has no guest count yet).

Show the offer as cards: photo, name, price and unit, the reason, and an Add button on each; for a lineup also an "Add all" button. Never add anything to the cart from an offer yourself; send the answer back and use the cart the reply returns.

### Sending the answer back

Send the latest offer back with the next message as `offer`. Always send it while that offer is the latest one, whatever the customer types.

Accepted from the cards (the ids the customer added; for "Add all", every id):

```json
{
  "messages": [ "...", { "role": "user", "content": "Add the photo booth" } ],
  "cart": [ { "itemId": "cmdj...", "quantity": 1 } ],
  "offer": { "id": "eyJrIjoic2luZ2xl...d8Qm3kX2Lp9...", "accept": ["cmp..."] }
}
```

Declined from the cards:

```json
{ "messages": [ "...", { "role": "user", "content": "Not this one" } ], "offer": { "id": "eyJrIjoic2luZ2xl...d8Qm3kX2Lp9...", "decline": true } }
```

Typed instead (the customer writes "yes", "sure", "the second one", "the unicorn one", "no", "something else"): send just the id and the server reads the words.

```json
{ "messages": [ "...", { "role": "user", "content": "yes" } ], "offer": { "id": "eyJrIjoic2luZ2xl...d8Qm3kX2Lp9..." } }
```

The reply to a yes adds exactly those items:

```json
{
  "ready": true,
  "message": "Done, the photo booth is in your cart. Anything else?",
  "cartAction": "add",
  "offerAnswer": "accepted",
  "items": [ { "id": "cmdj...", "name": "DJ Package", "quantity": 1 }, { "id": "cmp...", "name": "Photo Booth", "quantity": 1 } ],
  "added": ["cmp..."],
  "removed": [],
  "total": 1000,
  "offer": null
}
```

The reply to a no adds nothing and may carry a new, different offer:

```json
{ "ready": false, "message": "No problem. A cotton candy station could be fun instead. Want me to add it?", "cartAction": "none", "offerAnswer": "declined", "offer": { "id": "...", "kind": "single", "question": "Want me to add it?", "items": [ { "id": "cmc...", "name": "Cotton Candy", "price": 150, "priceUnit": "each", "photoUrl": null, "reason": "A sweet treat guests can grab anytime." } ], "total": 150 } }
```

An unclear answer ("yes" to a choice of three, "maybe") gets one short question, and `offer` is the SAME offer again (same id), so keep the cards up.

- `accept` ids that were not in that offer, or that the party may not have (age, date), are ignored.
- An offer id is signed by the server and expires after a day; a changed or old one is ignored as if none were sent.
- A message that is not an answer ("Do you have face painting?") drops the pending offer and is handled as a new request.

### What to read and what to send

| Read in the reply | Meaning |
|---|---|
| `offer` | The offer to show as cards, or `null` |
| `offer.id` | Send it back with the next message |
| `offer.kind` | `single`, `choice` or `lineup` |
| `offer.question` | The question to show above the cards |
| `offer.items[]` | `id`, `name`, `price`, `priceUnit`, `photoUrl`, `reason` |
| `offer.total` | Total of the offered items |
| `offerAnswer` | What the server read about the previous offer |
| `cartAction`, `items`, `added`, `removed`, `total` | As before; `items` is the whole cart when it changed |

| Send with a message | When |
|---|---|
| `offer: { id }` | Always, while an offer is the latest one |
| `offer: { id, accept: [ids] }` | The customer pressed Add (or Add all) |
| `offer: { id, decline: true }` | The customer dismissed the cards |
| `eventDate: "YYYY-MM-DD"` | When the party's date is known, so only free items are offered |
