# Truynin: AI agents and case management for law firms

Truynin is a subscription (B2B SaaS) product for solo attorneys and small law firms. Lawyers keep their cases, deadlines, tasks, notes, documents and billable time in one workspace. Six AI agents, powered by Claude, work from that case file:

| Agent | What it does |
|---|---|
| Research | Issue memos: elements, defenses, helpful and harmful facts, case-law search queries |
| Drafting | Demand letters, meet-and-confer letters, motion outlines, engagement letters, client updates |
| Document review | Summaries, parties, dates, amounts, risky clauses; dockets dated obligations |
| Deadline | Pulls every date out of orders and emails and adds them to the case calendar |
| Intake | Turns raw client-call notes into a structured new case |
| Billing | Turns "1.5h drafting discovery" into a clean time entry; pre-bill review |

## How it makes money

| Plan | Price | Open cases | AI runs / month |
|---|---|---|---|
| Free | $0 | 3 | 10 |
| **Solo** | **$49/mo** or $490/yr | 50 | 300 |
| **Pro** | **$99/mo** or $990/yr | Unlimited | 1,000 |

- **Every sign-up gets a 14-day trial of Solo**, with no card required. After the trial, the account drops to Free unless the user subscribes.
- **Upgrades go through Stripe Checkout**, and the Stripe customer portal handles plan changes, card updates, invoices and cancellation.
- **Limits are enforced on the server.** The database refuses a new open case past the plan limit, and the `agent` function counts and caps AI runs. Editing the browser code can't unlock a plan.
- **Downgrades never delete data.** Users keep and can export every case. Only adding new open cases is limited, which keeps the product fair and the upgrade prompt honest.
- The Free plan and the end of the trial both lead to the upgrade. Users see a running trial countdown, a usage meter in the sidebar, and an upgrade dialog when they hit a limit. When the AI runs out, agents fall back to the basic built-in assistant instead of stopping.

### Unit economics (rough)

Each AI run is one Claude request (`claude-opus-5-6` at medium effort; $4 per million input tokens, $20 per million output tokens). A typical run with a case file costs about **$0.03 to $0.10**. Stripe takes about 2.9% + $0.30 per charge.

| Plan | Revenue | AI cost if the user takes every run | AI cost at a typical 30% use |
|---|---|---|---|
| Solo | $49 | $9 to $30 | $3 to $9 |
| Pro | $99 | $30 to $100 | $9 to $30 |

Pro can lose money on a user who takes all 1,000 runs with very long case files. To protect the margin, either lower Pro's `ai_runs_month` in `supabase/billing.sql`, or set `TRUYNIN_MODEL=claude-sonnet-5-6`, which costs about half as much. Watch real usage in the `ai_usage` table before you change anything.

## Architecture

```
Browser (static site)            Supabase                               Outside services
─────────────────────            ─────────────────────────────          ────────────────
index.html  landing + pricing    Auth (email + password)
signup/login/reset pages  ─────▶ Postgres + row-level security
app.html    workspace            · cases           (your data)
  js/store.js   sync ──────────▶ · billing_accounts (written by webhook only)
  js/billing.js plans ─────────▶ · ai_usage, plans, my_entitlements()
  js/agents.js  fallback agents  · trigger: open-case limit
  js/app.js     UI               Edge functions
                     ──────────▶ · billing-checkout ──────────────▶ Stripe Checkout
                     ──────────▶ · billing-portal   ──────────────▶ Stripe portal
                                 · stripe-webhook   ◀────────────── Stripe events
                     ──────────▶ · agent  (quota) ────────────────▶ Claude API
```

No build step: the front end is plain HTML, CSS and JavaScript and can be hosted anywhere static (GitHub Pages, Netlify, Cloudflare Pages).

## Going live: setup checklist

You need a Supabase project (this repo points at `gzpmeidzfwxhpirymgcz` in `js/config.js`), a Stripe account and a Claude API key.

1. **Database.** In the Supabase SQL editor, run `supabase/schema.sql`, then `supabase/billing.sql`. Both are safe to run again.
2. **Stripe products.** In the Stripe dashboard, create two products, Solo and Pro. Give each a monthly and a yearly recurring price ($49 and $490; $99 and $990). Copy the four `price_...` IDs.
3. **Stripe customer portal.** Under Settings, Billing, Customer portal, allow customers to switch between the Solo and Pro prices, cancel, and update their payment method.
4. **Secrets.** Copy `supabase/.env.example` to `supabase/.env`, fill it in, then run:
   ```bash
   supabase secrets set --env-file supabase/.env
   ```
   For the Claude key, create one at https://platform.claude.com. Opus 5.6 needs your Anthropic organization on 30-day data retention; under zero data retention, set `TRUYNIN_MODEL=claude-opus-5-5`.
5. **Deploy the functions.**
   ```bash
   supabase functions deploy billing-checkout billing-portal agent
   ```
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
6. **Webhook.** In Stripe, under Developers, Webhooks, add the endpoint `https://<project>.supabase.co/functions/v1/stripe-webhook` with these events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET` and set the secrets again.
7. **Auth URLs.** In Supabase, under Authentication, URL configuration, set the Site URL to your domain and add `https://your-domain.com/login.html` to the redirect URLs.
8. **Host the site.** Serve the repository root (for example GitHub Pages: Settings, Pages, deploy from branch). Add that origin to `APP_ORIGINS`.
9. **Test it end to end** in Stripe test mode with card `4242 4242 4242 4242`: sign up, upgrade, run an agent, open the billing portal and cancel. Then switch to live keys.

Until the AI key is set, the agents keep working on the built-in rule-based engine and the workspace says so. Until the Stripe prices are set, the upgrade buttons say billing isn't set up yet.

## Run locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. The site uses the hosted Supabase project in `js/config.js`.

## Project structure

```
index.html                 Landing page and pricing
signup.html, login.html,   Account pages (Supabase Auth)
forgot/reset-password.html
app.html                   Workspace
css/styles.css             Design system
js/config.js               Public Supabase URL and publishable key
js/auth.js, auth-pages.js  Sign-in helpers
js/store.js                Cases in memory, synced to Postgres, handles plan-limit refusals
js/billing.js              Plans, entitlements, Checkout, portal, AI agent calls
js/agents.js               Built-in rule-based agents (offline fallback)
js/app.js                  Workspace views: dashboard, cases, case file, agents, calendar, billing, settings
supabase/schema.sql        Cases table with row-level security
supabase/billing.sql       Plans, billing accounts, AI usage, limits
supabase/functions/        Edge functions: billing-checkout, billing-portal, stripe-webhook, agent
```

> Truynin is not a law firm and does not provide legal advice. An attorney must review every AI output before anyone relies on it.
