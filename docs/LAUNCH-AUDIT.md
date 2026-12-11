# Launch audit: Ask GO, delivery radius, Stripe go-live (2026-12-11)

Read only. No code, setting or record was changed. Sources: the admin repo at main `9341fb6`, the storefront repo at main `cd0e67c`, and SELECT-only queries against production (each run inside a read-only transaction that was rolled back). "Confirmed" means seen in code and, where it applies, reproduced by running the same logic or seen in production data. Anything else says "not verified". The owner launches on Dec 26; Stripe goes live on Dec 23.

## What to build, in order

| # | What | Repo | Size | Risk | When |
|---|---|---|---|---|---|
| 1 | Clear the test data, including the test Stripe customer ids, from an owner-approved keep list | Admin (data) | S | Medium: it deletes rows; dry run first | Before Dec 23 |
| 2 | Ask GO: let "add" through (the question check blocks it) | Admin | S | Low | Now |
| 3 | Ask GO: ask the follow-up questions before the first cart, and raise the conversation length cap | Admin, small store copy | S to M | Medium: changes how Ask GO talks | Now |
| 4 | Ask GO: age and audience on items, filled in by category, enforced on the server | Admin, data | M | Medium | Now, with #3 |
| 5 | Ask GO: the owner's FAQ as a setting the prompt reads | Admin | S | Low | With #3 |
| 6 | Delivery radius: settings, distance check, "Outside delivery area" requests, staff override | Admin | M | Medium: touches checkout routing | Dec 15 to 19 |
| 7 | Delivery radius: the store tells the customer at the address step and in My party | Storefront | S to M | Low to medium | With #6 |
| 8 | One customer phone number on the store, tappable | Storefront | S | Low | With #7 |
| 9 | Stripe go-live: live keys, a live webhook endpoint, rebuild the store | Railway, Vercel, Stripe | S | High if done wrong; small to do | Dec 23 |
| 10 | Ask GO "learning": save conversations and outcomes, a staff review screen, approved examples fed back | Admin, store | L | Medium: privacy and prompt size | After launch |

Sizes: S is up to half a day, M is one to two days, L is three days or more, each including tests.

## Decisions the owner must make

1. **Which existing records are real.** Production has 60 bookings, 19 customers, 118 leads and 7 storefront requests, almost all tests. Names that may be real: Andy Caron (4 bookings), Mel B (2), john d (1), Dana Whitfield (1), Anthony Regalado (4). Every payment in the database was made in Stripe test mode (`cs_test_` sessions), so none of them is real money. The cleanup (#1) needs a keep list from the owner.
2. **An address that cannot be measured.** When Google cannot be reached or the daily lookup cap is hit, the admin saves the address without a map point. Should such an order book normally and be flagged for staff (recommended), or be treated as outside the area?
3. **The edge of the radius.** Is exactly 60.0 miles inside? (Recommended: yes, 60 or less is inside.)
4. **Which phone the outside-area message uses by default.** There are two numbers in Settings > Business today, and the store shows the wrong one in places (see Part 2, "The phone number").
5. **Age bands for items.** Recommended: "All ages", "Kids", "Teens and adults", "Adults only (21+)". Someone has to approve the pre-filled values for 385 items. Part 1 explains how to pre-fill them.
6. **The FAQ answers.** The client's "Ask GO FAQ and Policies" document (Nov 15) has defaults in brackets still waiting on the owner. It is not in either repo, so its contents are not verified here.
7. **How many questions Ask GO asks before the first cart,** and how long a conversation may run (each extra turn costs a model call).
8. **How long saved Ask GO conversations are kept,** if #10 is built. They contain names, phone numbers and emails.

## What worries me

- **Test holds are blocking real dates right now.** Snow Cone Station has 2 units. Both are held by test bookings on Dec 19 ("Claude Account Flow", "Claude Portal Test") and both on Dec 25 ("TEST ANTHONY" twice). Another test hold sits on Dec 26 ("Claude Split Test"). A real customer cannot book a snow cone station on Dec 19 or Dec 25 until these are cleared.
- **Test Stripe customer ids will break live payments.** 3 customers and 3 bookings carry a Stripe customer id made in test mode (`server/payments.ts:118-125` reuses it on every payment). With live keys, Stripe answers "No such customer" for those, so those customers cannot pay until the ids are cleared. This is part of #1.
- **"Paid" bookings that are not paid.** Andy Caron's Dec 12 booking shows its retainer and balance as paid, and the Feb 27 and Mar 27 bookings show retainers paid. All were test-card payments. If any of these is a real customer, they have paid nothing. Not verified whether they are real.
- **Ask GO tells the customer it added something it did not add.** When the safety check blocks an add (Part 1), the model's own reply ("Added a photo booth") is still sent, while the cart stays the same.
- **The admin folder on this Mac is linked to the wrong Railway project.** `railway status` in `~/go-parties-admin` names `pathintel-prod`. A `railway up` or `railway logs` from that folder would act on PATH Intel, not GO. I did not touch it. Because of that, the production server logs were not read, and the "dropped id" warnings in them are not verified.
- **The Stripe webhook still points at the old Railway address** (per GO-LOG, Block D1). That works today. A live-mode endpoint is a new registration in Stripe either way, so register it at `https://admin.thegoeventgroup.com/api/webhooks/stripe`.

---

## Part 1. Ask GO

How it works today: the store sends the whole chat, the cart and the guest count to `POST /api/recommend` (`server/routes/recommend.ts`). The admin builds a system prompt from fixed instructions (`INSTRUCTIONS`, lines 115 to 170), the whole priced, visible catalog (385 items, one line each: id, name, category, price, unit, description; `catalogLine`, line 111), the store's occasion if it agrees with the chat, and the cart. The model answers through one tool with `ready`, `message`, `cart_action` (none, add, remove, replace), `item_ids`, `guest_count` and `suggestions`. The admin applies the action (`server/askCart.ts`, `applyCartAction`) and returns the whole cart. The store replaces its cart only when `cartAction` is not "none" (`src/state/ask.tsx`, the `send` function).

### 1.1 "It can remove items but not add them"

**Cause, confirmed.** A safety check added in Block FIX1 overrides the model whenever the customer's last message looks like a question that names no change: `server/routes/recommend.ts:396` calls `wantsCartChange(lastUser)` (`server/askCart.ts:58-68`). The check treats a message as a question when it ends in "?" or starts with what, how, do, is, can, could, anything and similar words. It then lets the change through only if the message contains one of a fixed list of change words.

Removals almost always use a listed verb ("remove", "take out", "drop"). Adds are often asked as questions without one. I ran the admin's own check on typical messages:

| Message | Result |
|---|---|
| Can you add a bounce house? | change allowed |
| Can we get a DJ too? | change allowed |
| Remove the DJ / Take out the bar | change allowed |
| What about a photo booth? | **blocked, cart kept** |
| Could you put in some games? | **blocked** |
| Can you find a slide too? | **blocked** |
| What else do you have for the kids? | **blocked** |
| Anything for the adults? | **blocked** |
| Do you have a cotton candy machine? | **blocked** |
| more ideas? | **blocked** |

When the check blocks a change, only `action` is set to "none" (line 397). The model's message is not rewritten, so the customer reads "Added a photo booth" while nothing was added.

Two smaller causes, both in code and neither verified in production:

- **Unknown ids are dropped silently.** For an add, the model must copy a 25-character item id from a 385-line catalog. An id it gets wrong is dropped (lines 426 to 428 only log it), the cart does not change, and the reply still says it added the item. A remove copies ids from the short cart list instead, which is easier.
- **The conversation stops after 10 messages** (`MAX_MESSAGES`, line 35), which is 5 customer turns. Occasion, guests and budget use 3 of them. The 6th customer message gets "That's as far as I can take this one here." Someone trying several additions hits this quickly.

The store side is not the cause. It applies add, remove and replace the same way (`src/state/ask.tsx`, `mergeCart`), and the admin returns the whole cart after any change. Confirmed in code and on the dev mocks in Block FIX1.

**Smallest fix (S, low risk):**

1. Narrow the check to what it was meant for. It should block a change only when the message is about delivery, setup, space, power, water, weather, timing, payment, prices or policies, and names no item or category. An add phrased as a question then goes through. Keep the existing tests and add the phrases in the table above.
2. When the admin overrides the model, or every requested id was unknown, do not send the model's "added" wording. Either ask the model once more with a note ("nothing was added, the ids were not in the catalog"), or answer with a plain line such as "I couldn't find that one. Can you tell me a bit more about what you want?"
3. Raise `MAX_MESSAGES` (see 1.2).

### 1.2 "Too few, too shallow questions; it jumps to a cart too fast"

**Cause, confirmed in the prompt.** Ask GO is told to do exactly this:

- `recommend.ts:118-119`: "The bar for ready is exactly three signals: occasion type, a rough guest count, and a budget signal. The moment all three are present... go ready immediately and recommend, even on the first message."
- `recommend.ts:129-131`: "Do not ask about logistics, venue, colors, preferences, or anything beyond those three signals... Ask at most one clarifying question per turn."
- The tool's `ready` and `message` descriptions repeat the same rule (lines 196 to 210).
- The store makes it faster still. Home's prompt placeholder is "Kid's birthday, 25 guests, backyard, about $800", and the starter buttons each name an occasion and a guest count ("Backyard birthday for 20 kids"). The admin's own contract notes that the first reply then usually goes straight to the budget question.

**Smallest fix (S to M, medium risk, since it changes how Ask GO talks):**

1. Replace the "three signals" rule with an intake list the model must cover before the first cart:
   - the occasion;
   - for a kids party, the child's age;
   - the guest count, and how many are kids;
   - the budget;
   - the date;
   - indoor or outdoor;
   - for outdoor, the yard surface (grass, pavement, sand), because bounce houses and water slides depend on it.

   Let it ask two related things in one turn (for example "How many kids, and how old is the birthday child?"), so the intake takes three or four turns, not seven. Answers already given in the first message are not asked again.
2. Change `ready` to mean "all intake answers are in, or the customer said to go ahead without them". A customer who says "just show me something" still gets a cart.
3. Send what the intake learned back in each reply (`age`, `date`, `indoor`, `surface`), next to `guestCount` and `occasion`. The store can then fill the date and guest count in checkout, and leads get the facts.
4. Raise `MAX_MESSAGES` from 10 to about 24. That is 12 customer turns: a 4-turn intake plus room to change the cart. Each turn is one model call, and the catalog part of the prompt is cached, so the cost is mostly the conversation itself. Keep the daily AI cap as it is.
5. Store: soften the placeholder to "Tell GO about your party" and let the suggestion buttons answer the intake questions (the admin writes them already).

### 1.3 "Not age appropriate: adult items for a 6 year old"

**Cause, confirmed.** Items carry no age or audience information.

- The Item table has no audience, age or tag field (`prisma/schema.prisma`, model Item, lines 784 to 832).
- The catalog line sent to the model is id, name, category, price, unit and description only (`catalogLine`, line 111).
- The admin already works out who the party is for from the customer's words (`audienceOf` in `server/askSuggestions.ts:56`, which recognises "6 year old" as kids). That reading is used only to filter the suggestion buttons (line 386). It never filters items, and the prompt says nothing about choosing items by age.

Which adult item was recommended to the owner is not verified: no conversation is saved (see 1.5).

**What the data has.** Production has 385 priced, visible items, the ones Ask GO sees. Every one lacks an age or audience tag. What exists:

- **Categories.** "Bar and Cigar" has 41 items. Most are adult only: cigar bars and lounges, live cigar rollers, beer, wine and cocktail packages, the kegerator, bartenders. Some are not: Soft Bar Drinks Package, Coffee and Espresso Bar, cups, ice, beverage tubs.
- **Other likely adult or teen-and-up items:** Casino Dealer and Tables, Single and Two Lane Axe Throwing ("for teens and adults"), Mechanical Bull, Billiards Table ("for teens"), Zombie Bounce House ("older kids"), Champagne Toast.
- **Descriptions.** About 42 descriptions mention an age or audience in words ("fun for kids and adults", "for teens and adults").

**Smallest fix (M, medium risk):**

1. Add one field to items: `audience`, with "All ages" (default), "Kids", "Teens and adults", or "Adults only (21+)". Optionally add a minimum age for rides and inflatables that have one.
2. Pre-fill it with a one-time script the owner reviews before it is saved:
   - Bar and Cigar is "Adults only", except the soft drinks, coffee, cups, ice and tubs, which are "All ages".
   - Items whose description says "teens and adults" are "Teens and adults".
   - Casino, axe throwing and the mechanical bull are "Teens and adults".
   - Everything else is "All ages".

   The owner reviews the list of perhaps 60 non-default items in Inventory > Items, not all 385.
3. Enforce it on the server, not only in the prompt. When `audienceOf` reads "kids", leave "Adults only" and "Teens and adults" items out of the catalog the model sees. Also refuse them in `applyCartAction` if the model names one anyway. The model then cannot pick them.
4. Add the audience to each catalog line ("for: adults only") and one line to the prompt telling it to match items to the party's ages.

The catalog is one cached prompt block today. A kids-only catalog is a second cached block, so the cost stays small.

### 1.4 The owner's FAQ document

**Today:** not loaded anywhere. The prompt has a short rule about delivery, rain and policy questions (lines 156 to 162) and "If you don't know an answer, say so and offer a person". The FAQ document is not in either repo; its contents are not verified here.

**Proposal (S, low risk):** a "What Ask GO knows" text box in Settings (Booking rules or a new Ask GO section, Owner only), up to about 8,000 characters. The owner pastes the FAQ there once the bracketed answers are decided. It goes into the prompt as its own cached block after the instructions. The instructions say to answer from it, quote no number that is not in it or in Settings, and offer a person when the answer is not there.

Settings numbers (retainer percent, balance days, cancellation window) should come in through the same token filling the policy uses (`fillPolicyText`), so the FAQ never contradicts Settings.

### 1.5 "Learn from its own conversations"

**Today, confirmed:** nothing is kept.

- No table stores an Ask GO conversation.
- A lead is written only when a reply changes the cart and the customer gave a name, email or phone (`recommend.ts:48`, `if (!who) return`). Even then it keeps only the customer's own lines joined together (`theme`) and the item list. It keeps no Ask GO reply, no cart action and no outcome.
- Production has 28 Ask GO leads, the newest from Nov 15. None of the owner's tests since the Nov 18 deploy produced one.

**What is realistic (L, post-launch):**

1. **Save every conversation** in a new table: the messages, each reply's cart action, the cart after each turn, the occasion and ages read, and the outcome, linked to the lead or booking it became. Outcomes are booked, sent as a request, "Talk to us", or abandoned. Keep them for a fixed time (decision 8), mask phone numbers and emails the same way the server log does, and never send one to the model again unless staff approve it.
2. **A staff review screen** under Leads: the conversations of the last week, filterable by outcome. Staff mark a reply "Good example" or "Wrong", with a short note on what it should have said.
3. **Approved examples back into the prompt.** Up to about 10 short approved exchanges, picked by staff, go into the cached prompt as worked examples ("A customer asked this, a good answer is this"). Staff notes on wrong replies become new rules the owner can accept into the FAQ box (1.4).
4. **A monthly look at the numbers:** how many chats end in a booking, which questions come up most, and which items are asked for but not in the catalog.

**What is not realistic:** Ask GO cannot retrain itself or change its own behaviour unattended. The model does not learn between conversations; only what is put into the prompt changes. Feeding every conversation back automatically would make the prompt large, slow and expensive, and would let one bad or abusive chat teach it wrong answers. A person has to choose what goes back in.

---

## Part 2. Delivery radius

The owner's rule: 60 miles in a straight line from the center of ZIP 06032 (Farmington, CT), measured to the event address. Both numbers are settings. Inside the radius nothing changes. Outside it no payment is asked; the order arrives as a request waiting on staff, the customer sees it in My party with the message and a tappable phone number, and staff see "Outside delivery area" with the distance and can override.

### 2.1 Where the event address and its map point live

- **Bookings:** `address` (text), `place_id`, `address_lat`, `address_lng`, the setup pin (`setup_lat`, `setup_lng`) and `address_check` (verified, needs_check, not_checked) (`prisma/schema.prisma`, Booking, lines 513 to 528).
- **Storefront requests** (`design_requests`) keep the same columns (lines 1077 to 1083).
- **Customers** keep their home address point separately (`home_lat`, `home_lng`). The radius must never read it.
- **Every address goes through `lookupAddress`** (`server/addressLookup.ts`). An exact street address returns the place with its point. A vague one is refused with "address-not-exact". When there is no key, Google is down or the daily cap is reached, the answer is "unavailable": the address is saved as typed, with no point.

**Does every checkout path have the point before payment?** In the store, yes, with one gap.

- **Tier call.** When the store sends the picked place, the tier call (`server/routes/tier.ts:66-73`) looks it up and has the point before any money is asked.
- **Hold.** The hold looks it up again (`server/routes/directBookings.ts:288-300`) before the booking or the payment session is made.
- **The gap.** When the lookup answers "unavailable" there is no point, so the distance cannot be measured (decision 2).
- **Production today.** Of 60 bookings, only 7 have a point (the 5 storefront bookings and the 1 staff booking since Block A9, plus one older). 28 older staff bookings have no address at all. The 7 storefront requests have no point stored; they predate the place being carried onto requests.

### 2.2 Which paths must apply the rule

| Path | Applies? | How |
|---|---|---|
| Store hold (`POST /api/bookings/direct`) | Yes | As a review reason, see 2.3 |
| Review rules (`reviewDecision`, `server/review.ts`) | Yes | Outside the area becomes a second reason next to the amount threshold |
| Tier call (`POST /api/bookings/tier`) | Yes | Answers tier 3 with reason "outside-area" and the distance, so the store knows before the customer pays |
| Ask GO | No change | Ask GO never books. Its carts go through store checkout, which applies the rule. It could mention the area when the customer names a town, but that is optional |
| Staff New booking | Warn only | Show the distance and an "Outside delivery area" badge in the review step (`POST /api/bookings/staff/preview`) and on the booking. Never block staff |
| Pay link (`/pay/:token`) | No change | A pay link exists only for a booking. An outside-area order is a request until staff convert it, and converting is the override |

### 2.3 The simplest fit

**Admin (M):**

1. **Settings, Booking rules, new section "Delivery area":**
   - Radius in miles (default 60).
   - Center ZIP (default 06032). When the ZIP is saved, its center point is looked up once with the Geocoding API and stored; the exact point for 06032 is not verified here.
   - Outside-area message (default the owner's wording, with `{{phone}}`).
   - Phone for this message (blank means the company phone, see 2.5).
2. **One pure function, `distanceMiles(center, point)`** (haversine, straight line), with tests at 59.9, 60.0 and 60.1 miles.
3. **`decideTier` and `reviewDecision`** take the event point. Outside the radius they return tier 3 with reason `outside-area` and the distance, whatever the total.
   - The hold already turns a tier 3 order into a storefront request with nothing held (`server/directBooking.ts:236-262`). No payment session is made, and the customer's place, pin, notes and guest count are kept.
   - Store the distance and the reason ("Outside delivery area, 74 miles") in the existing `review_reason`, and a new `outside_area` true/false on the request.
4. **Leads > Storefront requests** shows "Outside delivery area" and the miles on the row and in the popup. Convert stays the override: staff convert it into a normal booking, and the pay link follows as for any converted request.
5. **`GET /api/customer/requests`** returns `outsideArea: true` and the filled message (with the phone) for such a request, built field by field like the rest.

**Store (S to M):**

1. **The earliest point is the event details step**, when the address is picked. The tier call already runs then (`src/pages/ItemWho.tsx:104-125`). Today a second tier answer is ignored when one is already in (`ItemWho.tsx:117`, `if (!b.tier) b.set(...)`), and changing the address does not clear the tier (`src/state/booking.tsx:224`, `RESETS_TIER` has no address). Both need a one-line change: a new picked address clears the tier, and the answer to the address check always replaces it.
2. **With reason `outside-area`**, the step shows the owner's message under the address with the number as a `tel:` link, and the button becomes "Send request" (the tier 3 path that exists today). There is no payment step.
3. **My party.** The request appears in the requests list as it does today ("Received"), with the outside-area message and the tappable number in place of the usual response promise. The Next step box says "We have your party" with the same message.
4. **The hold re-checks the tier anyway**, so an address changed at the last moment is caught as `tier-changed` and the store asks again.

### 2.4 What My party shows

An outside-area order is a storefront request, never a booking, until staff convert it. My party lists requests today (`GET /api/customer/requests`, the "Requests" section) with their status (Received, Being reviewed, Turned into a booking, Closed). With this change it shows the request as Received with the owner's message and the tappable phone number. Once staff convert it, it becomes a normal booking with its pay link, as today.

### 2.5 The phone number

**Stored today, in Settings > Business:**

- **"Company phone (used in texts and emails)"** (`rushContactPhone`). Live value "(413) 391-4635". It is used in texts and emails, on crew pages and for short-notice bookings.
- **"Phone on contracts"** (`contractPhone`). Live value "413.391.4635 (GO!DJ)". It is printed in the contract header. The public settings send it to the store as `companyPhone` (`server/routes/settings.ts:38`).

**Shown on the store:**

- My party, its Next step box and requests list, and the pay screen use `companyPhone` first (`src/pages/MyParty.tsx:130`, `src/pages/Pay.tsx:80`). So customers see "413.391.4635 (GO!DJ)" as plain text, not tappable.
- The short-notice line on the date step (`src/components/go/ItemWhen.tsx:138-141`) and the held screen (`src/pages/ItemHeld.tsx:79`) use `rushContactPhone`. The date step is the only `tel:` link on the store.
- The admin itself uses the company phone in Ask GO's end-of-conversation line and the daily cap line.

**Recommendation (S):** the outside-area message uses "Company phone (used in texts and emails)" by default, with its own optional number. On the store, every "call or text GO" line reads the company phone and shows it as a `tel:` link with digits only. Leave "Phone on contracts" for contracts. The owner confirms (decision 4).

### 2.6 Edge cases

- **No event address yet.** A store order cannot reach the hold without one: the event details step requires it. The tier asked before the address is picked does not apply the rule. Staff bookings may have none; they get no badge until an address is added.
- **Address that cannot be measured** (lookup "unavailable"). Recommended: book normally and raise a bell alert "Delivery distance not checked" (decision 2).
- **Address changed later.** Customers cannot change an event address; only staff can, in the booking popup (`server/routes/bookings.ts:438`) and through payments (`server/routes/payments.ts:133`). After a staff change, `checkBookingAddress` already runs. Add the distance check there and raise a bell alert if the new address is outside, without changing the booking.
- **Reschedule.** It changes the date, not the address. Nothing to do.
- **Staff override.** Converting the request is the override. It should record who converted it with the reason "Outside delivery area, converted by {name}" on the request's history, as Dismiss and Convert already do.
- **Ask GO and a far town.** Covered by checkout. Optional later: Ask GO mentions the area when a town is named.

---

## Part 3. Stripe go-live on Dec 23

### 3.1 Is it still a key swap?

Yes. Nothing in code names a mode.

- The admin reads `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from the environment (`server/stripe/client.ts:27-33`) and calls itself live when the key starts with `sk_live_` or `rk_live_` (line 43).
- The store reads `VITE_STRIPE_PUBLISHABLE_KEY` at build time (`src/lib/stripe.ts:9`).

What the swap actually is:

1. **Railway (GO admin service, not PATH Intel):** set `STRIPE_SECRET_KEY` to the live secret key.
2. **Stripe dashboard, live mode:** register a webhook endpoint at `https://admin.thegoeventgroup.com/api/webhooks/stripe` for the six events listed in GO-ROADMAP (checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, payment_intent.payment_failed, charge.refunded, charge.dispute.created). Put its signing secret in Railway as `STRIPE_WEBHOOK_SECRET`. A live endpoint has its own secret; the test one will not verify live events.
3. **Vercel:** set `VITE_STRIPE_PUBLISHABLE_KEY` to the live publishable key, then **redeploy the store**. The key is built into the page, so changing the variable alone does nothing.
4. **Clear the stored test Stripe customer ids first** (3.3), or those customers cannot pay.
5. **Check:** Settings > Integrations shows "Online payment is set up, live". Make one real small payment and refund it by hand in Stripe.

Whether the Stripe account is verified for live payments is not verified here.

### 3.2 What changed since the earlier Stripe check (Block T1, Oct 27)

None of these changes how keys or sessions work. All of them change amounts or where a payment starts:

- **Block F1 (Nov 13), pay links.** Every booking has a pay token. Payments now also start from `POST /api/pay/:token/session` and the admin's own `/pay/<token>` page, besides checkout and My party. Paid means Confirmed for small rentals (`confirmIfPaid`). The admin never refunds through Stripe; refunds are made by hand in Stripe and logged.
- **Block FIX1 (Nov 18), one pricing rule.** Per-guest items cost price times guests, and quantities are charged. The Stripe retainer and balance come from the booking's total through `amountsFor`, so amounts are higher and correct now. "Small rentals collect: full amount" is still a setting (`tier1Collect`).
- **Block FIX1b (Dec 1), line prices.** Booking lines with no unit (`booking_lines`) are priced and included in the total. Production has none yet (0 rows).
- **Block F3b (Nov 15), policy acceptance on the pay link.** It does not affect Stripe.
- **The storefront pay screen at `/pay/:token`** embeds Stripe's form. Whether it works under the page's `Referrer-Policy: origin` is not verified on the live site.

### 3.3 Test data to clear before Dec 23

Production row counts today:

| Table | Rows | What to do |
|---|---|---|
| bookings | 60 | Delete every test booking. Keep only those on the owner's keep list (decision 1). Their held units free the Dec 19, 25 and 26 dates |
| booking_units | 60 | Goes with its booking |
| booking_lines (no-unit lines) | 0 | None today. Any made by tests before Dec 23 go with their booking; check the count again on the day |
| booking_addons | 15 | Go with their booking |
| gigs / gig_offers | 22 / 8 | Delete those of deleted bookings. Crew may have been texted about test gigs |
| payments | 14 | All test mode (`cs_test_`). Delete all |
| stripe_events | 10 | All test mode. Delete all, so a test event id never meets a live one |
| refund_records | 0 | Nothing |
| customers.stripe_customer_id | 3 set | Set to empty on every kept customer |
| bookings.stripe_customer_id | 3 set | Set to empty on every kept booking |
| quotes | 38 | Delete (tier 2 quotes from tests) |
| agreements / contract_documents / contract_service_rows | 18 / 8 / 23 | Go with their booking or request |
| design_requests (storefront requests) | 7 | Delete the tests |
| cancellation_requests | 1 | Delete if its booking goes |
| wedding_details | 2 | Delete if their booking goes |
| leads / lead_activities | 118 / 153 | 56 leads look like tests by name or text; the owner confirms the rest |
| customers / sessions | 19 / 8 | 13 look like tests; delete them and their sessions |
| notifications | 48 | Delete; they point at deleted records |
| message_logs | 140 | Keep as a record or delete with the bookings; owner's choice |
| address_lookups, usage_counters, automation_runs | 14 / 23 / 1732 | Keep (caches and counters) |

**How:** Block C1 ("clean slate") is the right place.

- Its dry-run script already exists: `imports/C1-clean-slate.mts`, untracked, dry run only, reads in a read-only transaction and writes `imports/C1-dry-run.md`.
- It was written before Block FIX1. Its table list shows no `booking_lines`, no clearing of `stripe_customer_id` on the customers and bookings that are kept, and no `cancellation_requests` or `contract_service_rows`. Those need adding.
- Its name list treats "anthony regalado" as a test, which the owner should confirm.
- Then: run the dry run again on current data, get the owner's approval of the list, add the apply step, and run it as one transaction. Also to settle: the "TEST F1" booking (Jan 10, 2027) was kept for a test-card payment that is no longer needed once Stripe is live, and "ZZTEST Anthony" was earlier marked as test data to keep.

---

## Method notes

- Production was read with SELECT only, in a read-only transaction, through the admin repo's `.env` connection string. Nothing was written.
- The change-word check in 1.1 was run by loading the exact regular expressions from `server/askCart.ts`.
- Not read: production server logs (the local Railway link points at another project), the client's FAQ document, the Stripe dashboard, and Railway and Vercel environment values.
