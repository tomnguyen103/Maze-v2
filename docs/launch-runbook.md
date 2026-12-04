# Launch runbook

This runbook lists plan Phase 4 (`docs/plans/profitability-upgrade-plan.md`) as
twelve owner steps. Run the steps in order. Each step has an evidence slot. A
step is complete only when its slot holds the evidence.

No agent runs a step. An agent prepares the code, the checks and this document.
The owner makes every account, policy, payment and production change.

Record no secret value here. Name the variable, never the value. Record a key,
a webhook secret, a card number or a user's email in no slot.

The detailed Stripe and migration commands are in the Live cutover section of
`docs/lifetime-membership-operations.md`. That section and this runbook use the
same variables.

## Steps

### Step 1: Record provider plans and costs

**Owner:** owner.

**Action:** Fill in the cost sheet below from the current account pages. Record
the plan name, the monthly price and the support contact for each provider.
Confirm that the host plan permits commercial use. Vercel Hobby does not.

**Evidence:** _empty_

### Step 2: Review children's privacy

**Owner:** owner.

**Action:** Complete the children's privacy review below against the actual
data flow. An adult-owned account does not by itself establish compliance.

**Evidence:** _empty_

### Step 3: Publish the terms

**Owner:** owner.

**Action:** Publish the privacy, purchase, refund, support and service-lifetime
terms before the live offer. The terms state one price, `$5.99 USD`, once.

**Evidence:** _empty_

### Step 4: Inspect the migration ledger

**Owner:** owner.

**Action:** Take a recoverable database snapshot. Run
`db/inspect/migration-ledger.sql`. It reads the catalog only and writes nothing.
A `present` false row does not prove that the migration never ran: an object
can be removed after the run. Investigate each false row against the execution
history and the catalog first. Apply a migration only when that review shows it
never ran, in file order, after a review of its dependencies.
`docs/migration-safety.md` gives the apply command.

**Evidence:** _empty_

### Step 5: Complete Stripe test-mode acceptance

**Owner:** owner.

**Action:** With `ECHO_MAZE_BILLING_MODE=test`, complete one test purchase and
one test refund. Confirm the one-time `$5.99 USD` Price and the signed webhook
destination. The Stripe test setup section of
`docs/lifetime-membership-operations.md` lists the events.

**Evidence:** _empty_

### Step 6: Configure the commercial host

**Owner:** owner.

**Action:** Select the approved commercial host plan. Run Live cutover step 1
to create the live Product, the one-time `$5.99 USD` Price, and the live webhook
endpoint. Do not enable Stripe Tax (exclusive), Adaptive Pricing, coupons, or
delayed payment methods on this Price or Checkout. Subscribe the live endpoint
to the nine Lifetime events only; omit non-Lifetime events. Store the live
values in your password manager, and do not deploy live Stripe keys before Step 8.
In `vercel.json`, update the CSP `connect-src` and `script-src` directives if
Clerk uses a custom domain. After you upgrade off Vercel Hobby, tighten the
`/api/internal/webhook-retry` cron schedule in `vercel.json`.

**Evidence:** _empty_

### Step 7: Reconcile payment provenance

**Owner:** owner.

**Action:** Run Live cutover steps 2 to 5 with the test secret key. Apply
migration `0031` and migration `0040`, then classify each stored purchase under
that test key. Confirm that a test purchase grants no live access and enters no
live Funnel Count.

**Evidence:** _empty_

### Step 8: Restrict live checkout to the owner pilot

**Owner:** owner.

**Action:** Set `ECHO_MAZE_BILLING_MODE=live`, the live `STRIPE_SECRET_KEY`,
the live `STRIPE_PRICE_ID`, the live `STRIPE_WEBHOOK_SECRET`,
`ECHO_MAZE_APP_ORIGIN`, `CRON_SECRET`, and `TRUST_PROXY_HEADERS=true` together in
one production deploy. Set `LIFETIME_PILOT_ACCOUNT_IDS` to the Clerk user id of
each Pilot Account. The Clerk dashboard shows the id on the user page, and it
starts with `user_`. Separate the ids with commas, spaces, or new lines. Never
use an email address. Keep `LIFETIME_PUBLIC_CHECKOUT_ENABLED=false` and
`RUN_ACCESS_ENFORCEMENT_ENABLED=false`. Any other Explorer receives the answer
"Lifetime Membership is not on sale yet."

**Evidence:** _empty_

### Step 9: Make the pilot purchase and refund

**Owner:** owner.

**Action:** Sign in with a Pilot Account and open `/play?membership=open`. Buy
with a card you own. This charges real money. While signed in, request
`GET /api/access` and expect `state` `member`. Refund the purchase in Stripe.
Request `GET /api/access` again and confirm `state` no longer returns `member`.
Request `POST /api/lifetime-checkout` and expect `membership_blocked`. Check
`/api/admin/memberships/<pilot-user-id>` and confirm the account shows `refunded`. Enforcement
stays off until step 11, so `enforcementEnabled` remains false and free Runs
still start. Replay the refund webhook event and confirm that `/api/access` does
not change.

**Evidence:** _empty_

### Step 10: Complete production acceptance

**Owner:** owner.

**Action:** On the production path, check desktop, mobile, keyboard and screen
reader play. Check a rollback with `RUN_ACCESS_ENFORCEMENT_ENABLED=false`.
Confirm that an existing Lifetime Member keeps access.

**Evidence:** _empty_

### Step 11: Open Public Checkout and enforcement

**Owner:** owner.

**Action:** Start this step only when the steps 9 and 10 receipts pass. Set
`LIFETIME_PUBLIC_CHECKOUT_ENABLED=true` and
`RUN_ACCESS_ENFORCEMENT_ENABLED=true` together in one deploy. The server
refuses live enforcement while Public Checkout is closed, so the order cannot
lock Explorers out.

**Evidence:** _empty_

### Step 12: Confirm readiness after activation

**Owner:** owner.

**Action:** Request `/api/ready` and expect 200. Request `/api/access/config`
and expect `enforcementEnabled` true. Any value other than the exact text
`true` keeps enforcement off. Sign in as an Explorer who is not a Pilot Account
and press Unlock. Confirm that Stripe Checkout opens, then leave it without a
payment. Request `GET /api/admin/funnel?from=YYYY-MM-DD&to=YYYY-MM-DD&mode=live&format=csv`
(with UTC dates spanning the step 9 purchase and refund) and confirm the funnel counts show the
step 9 purchase and refund. Complete the PostHog live check under Launch records.

**Evidence:** _empty_

## Launch records

The F3 records (ADR 0049 and `docs/data-privacy.md`) leave three owner
decisions to this runbook. Record each outcome in its evidence slot.

### PostHog live check

**Owner:** owner.

**Action:** Decide whether production sends product events to PostHog. To send
them, set `POSTHOG_API_KEY` in the production environment. Set `POSTHOG_HOST`
only for a host other than the default in `.env.example`. With no key,
`server/product-events.js` forwards nothing. After step 12, start one Run as a
signed-in Explorer, because only a Run start (`POST /api/access/runs`) sends a
`run_access_decision` event. Confirm in the PostHog project that the event
arrives with `source` `server` and no Explorer id or email. With no key, record
that no event arrives: that outcome is valid. The server forwards two more
events: `guest_demo_access_decision` for a Guest Run and `lifetime_confirmation`
for a confirmed Checkout. No Financial Fact or Funnel Count goes to PostHog.

**Evidence:** _empty_

### Financial retention decision

**Owner:** owner.

**Action:** Code deletes no Financial Fact (ADR 0049). Decide how long the
business keeps Financial Facts, under the tax and accounting rules that apply
to it. Decide how long Funnel Counts stay. Record both periods and their
reasons. `docs/data-privacy.md` names this decision.

**Evidence:** _empty_

### Campaign Code list review

**Owner:** owner.

**Action:** Review the Campaign Codes in `shared/campaign-codes.js` against the
channels in `docs/acquisition/README.md`. A code holds only lowercase letters,
digits and hyphens, at most 32 characters (`db/migrations/0033_funnel_counts.sql`).
The match ignores letter case and outer spaces, so `?c=YouTube` counts as
`youtube`. A link with a code outside the list counts under the empty campaign. Add or
remove a code through a reviewed code change before Phase 5 starts.

**Evidence:** _empty_

## Gate removal

The pilot checkout gate is temporary (ADR 0050). After step 12 passes, open a
change that removes `resolveCheckoutGate`, the `checkout_closed` answer, the
enforcement coupling and the two variables `LIFETIME_PILOT_ACCOUNT_IDS` and
`LIFETIME_PUBLIC_CHECKOUT_ENABLED`. Remove both variables from the production
environment after that change deploys.

## Cost sheet

The plan figures in section 7 are illustrations, not invoices. Record each
actual cost from the provider account. Leave a cell empty until an invoice or
an account page shows the figure.

| Provider | Service | Plan | Actual monthly cost | Recurring charge | Support contact |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Stripe | Payments |  |  |  |  |
| Vercel | Host |  |  |  |  |
| Clerk | Sign-in |  |  |  |  |
| Neon | Database |  |  |  |  |

Questions come from the bundled reviewed deck (ADR 0048), so no model
provider has a row. Record one row for each other service that charges money. A new recurring
charge needs owner approval before it starts.

## Children's privacy review

Use the actual data flow and the
[FTC COPPA guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions).
Answer each question with the evidence that supports the answer.

| Area | Question | Answer and evidence |
| :-- | :-- | :-- |
| Child accounts | Can a child under 13 create an account, and what does the sign-up ask? |  |
| Consent | Who gives consent before a child's data is stored? |  |
| Public profile | What does a scoreboard or profile show to other people? |  |
| Scoreboard | Can a child's name or chosen handle appear in public? |  |
| Telemetry | Which events leave the browser, and what does each one hold? |  |
| Deletion | How does a parent delete a child's account and data? |  |

Record the outcome in the step 2 evidence slot.
