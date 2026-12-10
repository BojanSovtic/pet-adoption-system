# Production readiness

_Re-assessed 2026-11-16 against `develop` (`2e496d7` plus the audit's cleanup); updated 2026-11-17 for the hosting decision and the Mongoose upgrade, and 2026-12-04 for B5, D2, D4 and React Router. The earlier batch-by-batch hardening log is in the Git history of this file._

> **2026-11-18, hosting changed:** the site is deployed on managed free tiers (Cloudflare Pages + Render Free + Atlas Free + Cloudinary), not the Oracle VM described below; see [progress.md](progress.md) "Status". For that setup:
> - **B2 and B4:** verified on the live site, through the smoke test, the cookie flags and a photo upload; the rate-limit check is still pending.
> - **B3:** partly done (2026-11-19). A manual `mongodump`, taken with a read-only user, exists on the owner's PC, and a restore drill of it passed. Still open: an off-machine copy, scheduled backups and a backup of the photos in Cloudinary. Atlas Free snapshots are a paid add-on, so they're excluded.
> - **B5:** done on `develop` (2026-12-04, not released): the privacy notice at `/privacy` with the operator and contact, the footer and registration links, and the note on the apply form; deletion requests follow [account-deletion.md](account-deletion.md). Retention periods are still undecided (D4).
> - **B6:** unchanged.
>
> B2 to B4 and the recommendations in §3 were written for the self-hosted VM. For the managed demo, the configuration, releases, smoke test, rollback and backups are in [deployment.md](deployment.md) "Live demo".

The application itself is in good shape for a small first release: the security controls below are implemented and tested. What is missing is mostly **operational**: scheduled, off-site backups, and two pieces of legal/account basics. The live demo runs on managed free tiers; the self-hosted alternative and why it was planned are in [deployment.md](deployment.md).

## 1. In place (verified in code and tests)

| Area | What | Evidence |
| ---- | ---- | -------- |
| Sessions | Server-side sessions in MongoDB (7-day TTL); `sid` cookie `HttpOnly`, `SameSite=Lax`, `Secure` in production; new id on sign-in; destroyed on sign-out | Tested (`auth.controller.spec.ts`); `Secure` only in code until a deployment |
| CSRF | `SameSite=Lax` plus an `Origin` check on unsafe methods | Tested (`UNTRUSTED_ORIGIN`) |
| Passwords | Argon2id, 64 MiB, 3 passes, pinned in `features/auth/password.ts`; dummy hash for unknown emails (timing) | Tested (`password.spec.ts`) |
| Abuse limits | Per-IP sign-in/registration, per-IP+email failed logins, per-user write limits (burst + daily), per-admin limits, per-IP write backstop | Tested (`RATE_LIMITED`); memory only, one instance |
| Authorization | Owner and sender ids from the session; owner-scoped queries; strangers get 404 for applications and conversations; role and suspension read from the database on every request | Tested |
| Data integrity | Application/pet changes in transactions that lock the pet first; unique partial indexes (one active application per user and pet, one accepted per pet, one open report per reporter and target); unique email | Tested, including concurrent acceptances |
| Input validation | zod on every body and query; repeated query parameters rejected; ObjectId checks; 100 kB JSON limit | Tested |
| Uploads | Auth, rate limit and ownership checked before parsing; type from magic bytes; re-encoded with sharp (no EXIF/GPS); 5 MB / 5 files; pixel limit; `nosniff`; random keys | Tested (`pet-image.spec.ts`) |
| Errors and headers | JSON errors only (`{ code, details? }`), no stack traces to clients, JSON 404 for unknown `/api` routes, helmet headers, no `X-Powered-By` | Tested (`app.spec.ts`) |
| Config | Env validated at startup (secrets ≥ 32 characters, `TRUST_PROXY` required in production, `LOG_LEVEL`); only `.env.example` files tracked | Tested (`trust-proxy.spec.ts`), `git ls-files` |
| Observability | JSON logs with request ids, no bodies/PII; `/api/health` and `/api/ready` | Tested (`logging.spec.ts`, `app.spec.ts`) |
| Lifecycle | Graceful shutdown on SIGINT/SIGTERM; clear startup failure when the port is taken or MongoDB isn't a replica set | `listen.spec.ts`; code |
| Admin | `requireAdmin` on the whole `/api/admin` router; provisioning only via `admin:grant`; audited transactions; hash-chained, tamper-evident audit log; nobody decides a report about themselves, and only admins can read reports | Tested (API, web, E2E) |
| Frontend | Route error boundaries; identity changes clear per-user caches; return paths after sign-in limited to same-app paths | Tested |

## 2. Blockers

### Before any deployment

| # | Problem | What to do |
| - | ------- | ---------- |
| B1 | ~~**`mongoose` 9.9.5 had two high advisories**~~ (GHSA-gg4r-jv3p-qx3c, connection-level `sanitizeFilter` not applied, which this app doesn't use; prototype walking on hydrate/set/merge) and two moderate ones. | **Resolved 2026-11-17:** `mongoose ~9.11.4` and `mongodb ~7.7.0` (the driver Mongoose 9.11 uses, so connect-mongo and Mongoose share one copy) in the root and `apps/api/package.json`. `pnpm audit --prod --audit-level high` passes; only React Router's two moderate advisories remain (§4). |
| B2 | **Production configuration not yet run on a server.** | **Prepared 2026-11-17, not resolved:** [`docker-compose.prod.yml`](../docker-compose.prod.yml), [`Caddyfile`](../Caddyfile) and [`.env.production.example`](../.env.production.example) ([deployment.md](deployment.md) §4). Verified locally: `docker compose config` and a production-mode run of the API bundle behind simulated proxy headers (16/16 checks, [deployment.md](deployment.md) §5). Resolved once the stack runs on the VM with the real `.env.production` and passes the smoke test. |
| B3 | **No backups.** The database and the photo volume would have no copy. | **Script and procedure prepared, not configured:** Atlas Free daily snapshots, plus [`scripts/backup.sh`](../scripts/backup.sh) from cron: `mongodump` and a photo archive, written to temporary files and checked before they count. They are kept outside the repository and build context (`/var/backups/pet-adoption`), uploaded to a private Backblaze B2 bucket with a key that can't delete, and followed by an optional monitoring ping sent only after a complete upload. A restore drill and recovery steps (incl. Atlas loss and a changed VM IP) are in [deployment.md](deployment.md) §8. The script's success and failure paths were tested locally with stand-in commands (2026-11-17). Resolved only after a *scheduled* run on the VM succeeds with its ping and one restore drill succeeds. |
| B4 | **Untested behind the real proxy and Atlas.** `Secure` cookies, client IPs and HTTPS detection depend on `TRUST_PROXY` matching Caddy; transactions on Atlas Free, the ARM64 build, `no-new-privileges`, `nginx:1.30-alpine`, the CSP and the network exposure have not run for real. | The same behaviour passed locally with simulated proxy headers; run the smoke test ([deployment.md](deployment.md) §7) on the deployed stack before inviting users. That includes its negative checks from outside the VM: only 22/80/443 open, Atlas refusing other IPs, spoofed `X-Forwarded-For` still rate-limited, 403 for non-admins on the admin API. |

### Before real users register

| # | Problem | What to do |
| - | ------- | ---------- |
| B5 | **No privacy notice or operator contact**, while the app stores names, emails, messages and photos, and shows applicants' emails to pet owners. | A privacy page (who runs the site, what is stored, who sees it, how to ask for deletion), a footer link, and a note on the apply form that the owner will see your name and email. Needs decision D4. |
| B6 | **No password reset.** A user who forgets their password can't recover the account (emails are unique, so they can't re-register either). | Either build reset by email (single-use, expiring, hashed token; sessions revoked; needs D2), or launch only to a small group you can help directly and treat reset as the first post-launch feature. |

## 3. Recommended for the first public release

Not blockers, but cheap and worth doing early:

- **Web security headers and compression** at the proxy (HSTS, CSP, `Referrer-Policy`, `nosniff`, gzip): configured in the [`Caddyfile`](../Caddyfile); check the headers and the browser console on the first deployment. Expected: one CSP warning from zod's `eval` probe (harmless; `z.config({ jitless: true })` at startup would remove it, a one-line code change).
- **Uptime monitoring** on `/api/ready` with email alerts, and a dead man's switch for the nightly backup (an external check pinged by `scripts/backup.sh`; [deployment.md](deployment.md) §8). Managed demo: the uptime part is done (two UptimeRobot monitors since 2026-11-19); the backup ping waits for scheduled backups.
- **A monthly maintenance routine** (OS and Docker updates with reboots, `dc build --pull` for base-image fixes, disk, B2 size, account emails; [deployment.md](deployment.md) §9). Nothing applies these automatically.
- **B2 Object Lock** on the backup bucket: the VM's key can't delete, but it can hide files, which the lifecycle rule removes after 7 days ([deployment.md](deployment.md) §8).
- **HSTS for a year from the first HTTPS response** (`Caddyfile`): intended, but it can't be withdrawn quickly; optionally start with a short `max-age` until the smoke test passes ([deployment.md](deployment.md) §4).
- **Require `UPLOADS_BASE_URL` in production** in `core/config/env.ts`, like `TRUST_PROXY`. The production compose file always sets it from `SITE_DOMAIN`, so this only protects other setups; low priority now.
- **Shutdown timeout:** `server.close()` waits for idle keep-alive connections; Docker kills the process after 10 s anyway, but closing idle connections (`server.closeIdleConnections()`) makes restarts clean.
- **Account deletion process.** There is no deletion yet, and deleting a user directly in the database would leave pets, applications and conversations pointing at a missing user. Until it exists, the privacy notice must say how deletion requests are handled. The notice does (2026-12-04): requests by email, handled with the manual procedure in [account-deletion.md](account-deletion.md).
- **Decide D5 and D6** (below) and document the result in `requirements.md`.
- **Clear cached pet details on identity change.** `setCurrentUser` removes per-user data but not `['pets', 'detail', …]`, so a hidden pet viewed by its owner or an admin stays in that tab's memory cache after sign-out.

## 4. Can wait until after the first deployment

- Email notifications for new applications and decisions (needs D2).
- Error tracking (Sentry or similar, D3); central log storage.
- ~~React Router 7~~: done 2026-12-02 (`react-router-dom` 7.18.7, released in `v1.2.0`; [progress.md](progress.md) "Status").
- Code splitting (one 716 kB / 218 kB gzipped chunk as of 2026-11-16). Automated accessibility checks exist (`accessibility.spec.ts`, axe, architecture.md §6 "E2E tests"); a manual keyboard and screen-reader review doesn't yet.
- ~~User reports of listings/accounts~~: done 2026-12-10 on `feature/admin-reporting` (members report members and listings, admins resolve or dismiss them; [requirements.md](requirements.md) "Reports"). Still open: blocking in messaging.
- A shared rate-limit store and object storage for photos: only needed for several API instances or a host without persistent disk.
- Scheduled `audit:verify` with the chain head stored outside the database.
- Building images in CI and pushing them to a registry instead of building on the server.
- Product batches B–D from [ux-benchmark.md](ux-benchmark.md), favourites, OAuth sign-in.

## 5. Decisions needed

- **D1, hosting:** **Decided 2026-11-18: managed free tiers** (Cloudflare Pages, Render Free, Atlas Free, Cloudinary), because the Oracle VM needs a card. The earlier recommendation (2026-11-17): Oracle Cloud Always Free VM (existing Docker stack + Caddy) with MongoDB Atlas Free and a free DuckDNS name; fallback a Hetzner CX23 at about €6/month ([deployment.md](deployment.md) §1). Still yours to confirm: the Oracle signup (credit card for verification), the home region, and whether to buy a domain instead of DuckDNS.
- **D2, email provider:** **Brevo, provisionally** (chosen during the email-confirmation work), used for confirmation emails since 2026-12-02: Render Free blocks SMTP, so it is called over HTTPS, and `pages.dev` offers no DNS for a sending domain. Real delivery is still unverified ([progress.md](progress.md) "Next steps"). Password reset and email notifications would use the same `emailSender`.
- **D3, error tracking** or logs only (logs only is fine to start).
- **D4, legal:** the operator identity and contact for the privacy notice (**decided 2026-12-04**: the owner, as a private individual in Serbia; the contact is in the notice); still open: how long applications, messages, reports (kept after a decision, with no time limit), suspended accounts and backups are kept.
- **D5, conversations about hidden listings:** starting one is refused (404), but replies in an existing conversation still work, because `sendReply` doesn't check the pet. Decide whether they continue, become read-only, or close.
- **D6, suspended owners:** their pets stay listed, so people can still apply and message, but the owner can't sign in to answer. Decide whether suspension should also hide listings or block new contact.
