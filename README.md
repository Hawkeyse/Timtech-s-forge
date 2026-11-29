# ⚡ TimTech

**Bot hosting built for Ghana.** Host Discord, WhatsApp, Telegram and Slack bots 24/7 —
deployed from GitHub, watched by a supervisor that restarts them when they fall over,
paid for in cedis with Mobile Money.

```bash
npm install
cp .env.example .env      # then edit the two secrets
npm run setup             # creates your admin account
npm start                 # → http://localhost:3000
```

Personal mode is on by default: only the seeded admin can sign in, registration,
billing, and admin-sales APIs are disabled, and bots get a personal allowance
(512 MB memory budget and 1 GB workspace per bot). Use `RUNTIME=docker` for
hard per-bot memory/CPU isolation. Set `PRIVATE_MODE=false` in `.env` only if
you intend to run a multi-account hosting service.

For a public demo, set `PRIVATE_MODE=false` before creating sample data:
`node src/db/seed.js --demo` → `kwame@example.com` / `Password123!`

---

## 💰 Plans

| Plan | Monthly | 6 Months | 1 Year | RAM | Bots | Storage |
|---|---|---|---|---|---|---|
| 🎟️ 7-Day Trial | ₵10 once | — | — | 512 MB | 1 | 1 GB |
| 🟢 Starter | ₵15 | ₵80 | ₵150 | 512 MB | 1 | 1 GB |
| 🔵 Basic ⭐ | ₵25 | ₵135 | ₵250 | 1 GB | 2 | 3 GB |
| 🟣 Pro | ₵40 | ₵210 | ₵400 | 2 GB | 5 | 5 GB |
| 🔥 Business | ₵60 | ₵320 | ₵600 | 4 GB | 10 | 10 GB |

Pricing lives in one file — [`src/plans.js`](src/plans.js) — and is served to the landing
page and the dashboard over the API, so what you advertise and what you charge can
never drift apart. All money is stored as **integer pesewas** (₵1 = 100p); no floats
touch a price.

---

## 🏗️ How it fits together

```
Browser ──HTTP──► Express API ──► SQLite (WAL)
   │                   │
   │                   └──► Supervisor ──► your bot's process
   └──WebSocket────────────► logs · status · metrics, live
```

| Layer | What it does |
|---|---|
| [`src/plans.js`](src/plans.js) | Plan catalogue: prices, limits, feature lists |
| [`src/db/`](src/db/) | SQLite connection, forward-only migrations, seed |
| [`src/lib/`](src/lib/) | Crypto, JWT, money, ids, validation, errors, logging |
| [`src/middleware/`](src/middleware/) | Auth, rate limiting, security headers, error shaping |
| [`src/runtime/`](src/runtime/) | **The supervisor** — process lifecycle, logs, metrics |
| [`src/services/`](src/services/) | Business logic: auth, bots, deploys, billing |
| [`src/routes/`](src/routes/) | HTTP surface, one file per resource |
| [`src/ws/gateway.js`](src/ws/gateway.js) | WebSocket fan-out to dashboards |
| [`public/`](public/) | Landing page, auth page, dashboard — no build step |

**No build step, anywhere.** The frontend is ES modules and hand-written CSS served
straight off disk. Change a file, refresh the page. Nothing to compile, nothing to
go stale, nothing to explain to the next person who touches it.

### The supervisor is the product

Everything else is paperwork around [`src/runtime/supervisor.js`](src/runtime/supervisor.js):

- **Auto-restart with exponential backoff** — 1.5s, 3s, 6s… capped at 60s.
- **Crash-loop breaker** — more than 8 crashes in 5 minutes and it stops trying,
  marks the bot as crash-looping and notifies the owner. Restarting broken code
  forever helps nobody and burns the CPU the customer paid for.
- **Survives platform restarts** — anything with `desired_state = 'running'` is
  brought back up on boot.
- **Honest metrics** — CPU and memory are summed across the whole *process tree*,
  not just the pid we spawned. Start commands go through a shell, so the direct
  child is often a 4 MB wrapper with the real bot underneath it.
- **Pluggable runtime** — `RUNTIME=local` runs bots as child processes (fine for one
  VPS). `RUNTIME=docker` runs each in a container with real memory and CPU ceilings.
  Same interface; the supervisor never learns which one it got.

### Deploys

`POST /api/bots/:id/deploy` clones the repo (shallow, or pulls if already there),
detects and runs the install step, works out the start command, and streams every
line of git and npm output into the customer's live console. Repository URLs are
matched against an allowlist pattern — HTTPS, GitHub/GitLab/Bitbucket only.

---

## 🔐 Security

- Passwords: **bcrypt**, cost 11.
- Bot secrets: **AES-256-GCM** encrypted at rest, decrypted only in memory at
  process start, masked in the UI unless you ask to reveal them.
- Sessions: JWT, 7-day expiry, checked against the database on every request.
- File manager: every path is resolved and confined to the bot's own workspace —
  `../../..` gets a 403.
- Bots run with a **deliberately small environment**: `PATH`, `HOME`, a temp dir and
  their own variables. The host's secrets are not inherited.
- Rate limits on auth (12 attempts / 10 min per IP+email) and on bot actions.
- CSP, `nosniff`, `X-Frame-Options: DENY`, HSTS in production.
- Paystack webhooks verified by **HMAC-SHA512** over the raw body — the browser is
  never trusted to say a payment succeeded.
- Every meaningful action lands in an audit log.

---

## 💳 Payments

Set `PAYSTACK_SECRET_KEY` and checkout goes to Paystack — MTN MoMo, Telecel Cash,
AirtelTigo Money and cards, charged in GHS. Amounts are already in pesewas, which is
exactly the minor unit Paystack expects.

Leave it empty and a **mock gateway** takes over: the full checkout → invoice →
subscription flow runs end to end without moving money, so you can demo and test it.

Payment is confirmed two ways, both idempotent: the `charge.success` webhook, and a
server-side `verify` call when the customer returns from the gateway.

---

## 🔌 API

```
POST   /api/auth/register              PATCH  /api/auth/me
POST   /api/auth/login                 POST   /api/auth/password
GET    /api/auth/me

GET    /api/bots                       POST   /api/bots
GET    /api/bots/overview              GET    /api/bots/:id
PATCH  /api/bots/:id                   DELETE /api/bots/:id
POST   /api/bots/:id/deploy|start|stop|restart
GET    /api/bots/:id/logs              DELETE /api/bots/:id/logs
GET    /api/bots/:id/metrics|events
GET    /api/bots/:id/env               PUT    /api/bots/:id/env
POST   /api/bots/:id/env/import        DELETE /api/bots/:id/env/:key
GET    /api/bots/:id/files             GET    /api/bots/:id/files/content
PUT    /api/bots/:id/files/content     DELETE /api/bots/:id/files

GET    /api/billing/plans              GET    /api/billing/me
POST   /api/billing/checkout           POST   /api/billing/invoices/:id/confirm
POST   /api/billing/auto-renew         POST   /api/billing/webhook

GET    /api/admin/stats|users|bots|invoices|audit
POST   /api/admin/users/:id/status|grant

GET    /api/site                       GET    /api/health
GET    /api/notifications              POST   /api/notifications/read

WS     /ws?token=…    → subscribe → log · log:replay · status · event · metric
```

---

## 🚀 Deploying it

### Where this can and cannot run

TimTech keeps customer processes alive around the clock, writes to a SQLite file
and a workspace directory per bot, holds WebSocket connections open, and hands
each bot a TCP port. That rules out serverless hosts entirely.

| Host | Works? | Why |
|---|---|---|
| VPS — Hetzner, DigitalOcean, Contabo, OVH | ✅ | Real processes, real disk, real ports. What this is built for. |
| **Oracle Cloud Always Free** | ✅ | A root VM with a persistent disk and arbitrary ports, free indefinitely. The only free tier that fits. It is ARM, and Oracle firewalls it twice — see [`deploy/ORACLE-CLOUD.md`](deploy/ORACLE-CLOUD.md). |
| Fly.io, Railway | ✅ | Long-running containers with a persistent volume attached. Neither has a free tier any more; both are cheap and correct. |
| Your own box / bare metal | ✅ | Same as a VPS. |
| Google Cloud free `e2-micro` | ⚠️ | Free forever, but 1 GB RAM and US regions only. Enough to prove a deploy works, too small to host customers on. |
| **Render / Koyeb free tiers** | ❌ | Scale-to-zero and an ephemeral filesystem. Bots die when the service sleeps, and `data/timtech.db` is gone on the next deploy. |
| **Vercel, Netlify, Cloudflare Pages** | ⚠️ | Can serve `public/` as a static landing page only. The API, login, database, WebSockets and bot processes need a separate persistent host. |

For a static-only Vercel deployment, the included [`vercel.json`](vercel.json)
publishes `public/` directly. This makes the marketing page available, but does
not deploy the Express API or enable sign-in, dashboard, payments, or bot hosting.

### Docker (the quickest correct path)

```sh
cp .env.example .env          # then fill in the secrets
docker compose up -d --build
```

The compose file mounts a named volume at `/app/data`, so rebuilding the image
never loses a customer's bots. Both the app port and the bot port range are
published — keep the range in step with `PORT_RANGE_*` in `.env`.

### Bare VPS

1. Node 22+, git, and python3 if you want to host Python bots. 2 GB RAM
   comfortably runs a few dozen small bots.
2. `git clone` into `/opt/timtech`, `npm ci --omit=dev`, write a real `.env`.
3. Generate both secrets properly:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. `sudo cp deploy/timtech.service /etc/systemd/system/` and enable it. The unit
   runs as an unprivileged `timtech` user and uses `KillMode=control-group`, so
   stopping the service stops the bots with it rather than orphaning them.
5. `deploy/nginx.conf` is a working reverse-proxy config — the part that matters
   is the WebSocket upgrade on `/ws` and a `client_max_body_size` large enough
   for uploaded archives.
6. Open the bot port range on the firewall: `ufw allow 26000:26999/tcp`.
7. Set `RUNTIME=docker` once paying customers share a box, so each bot gets a
   container with real memory and CPU ceilings instead of a bare child process.
8. Back up `data/timtech.db` — it is the whole business. Snapshot `data/bots/` too.

`deploy/provision.sh` does steps 1-7 on a fresh Debian 12 / Ubuntu 24.04 box:

```sh
scp -r . root@YOUR_SERVER:/opt/timtech
ssh root@YOUR_SERVER 'bash /opt/timtech/deploy/provision.sh'
```

### Oracle Cloud Always Free

The cheapest correct home for this, and the one `provision.sh` has special
handling for — it stands the image's own iptables rules down, which otherwise
hold the bot ports shut whatever `ufw` is told, and warns you that the box is
ARM. Three things it cannot do for you, because they live in Oracle's console:
pinning the shape to **2 OCPU / 12 GB** (not the 4/24 every older guide quotes
— that ceiling was halved in June 2026 and over-limit instances are being
terminated), opening 80, 443 and 26000-26999 in the **VCN security list**, and
upgrading to Pay-As-You-Go so the instance is not reclaimed for being idle.

[`deploy/ORACLE-CLOUD.md`](deploy/ORACLE-CLOUD.md) walks through all of it.

### Before you take real money

- Replace `JWT_SECRET` and `ENCRYPTION_KEY`. The defaults are development-only,
  and `ENCRYPTION_KEY` is what protects every customer's bot tokens.
- Change the seeded admin password.
- Set `PAYSTACK_SECRET_KEY`, or checkout stays on the mock gateway.
- Point `PUBLIC_URL` at the real domain so payment callbacks and webhook URLs
  are correct.

---

## 🗺️ Worth building next

- **Backups** are advertised on Pro and Business but not yet implemented — a nightly
  tar of each workspace to object storage is the honest next step.
- **Disk quotas** are stored per plan but not enforced at the filesystem level.
- **Private repos** via deploy keys, and ZIP upload for people without git.
- **Custom domains** for bots that also serve HTTP.
