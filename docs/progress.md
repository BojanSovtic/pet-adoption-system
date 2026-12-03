# Progress

_Last updated: 2026-12-02, after the release with email confirmation and React Router 7 and the replacement of the live demo data. `master` = `d865c9d` (PR #5), not yet tagged (`v1.1.0` is `e158a4f`). Earlier dated entries are in the Git history of this file._

## Status

**Deployed as a demo on managed free tiers (2026-11-18):** `https://pet-adoption-26o.pages.dev`. Hosting: Cloudflare Pages (web app + a Pages Function that proxies `/api`), Render Free (the API's Docker image, Frankfurt), MongoDB Atlas Free (Frankfurt), Cloudinary Free (photos). It replaces the Oracle VM plan, which needed a card. The self-hosting setup (`docker-compose.prod.yml`, `Caddyfile`, `scripts/backup.sh`, [deployment.md](deployment.md)) stays in the repository; the managed settings are in [`.env.render.example`](../.env.render.example).

- **Verified on the live site:** smoke test through the site (health, readiness, lists, error codes, forged proxy headers stripped, foreign `Origin` refused, security headers); direct calls to the API host refused (`PROXY_REQUIRED`); registration with a `Secure`/`HttpOnly`/`SameSite=Lax` session cookie that survives a reload; pet creation and a photo upload served from Cloudinary without CSP errors.
- **Release (2026-12-02):** `develop` merged into `master` (PR #5, merge commit `d865c9d`); CI green on both, and deployed (Render API, Pages web). Contents: email confirmation (Brevo), required rejection reasons, toast and form fixes. The production dependency audit passes (`pnpm audit --prod`: no known vulnerabilities) after `cross-spawn` 7.1.2 (lockfile only) and React Router 6.30.6 → 7.18.7 (`react-router-dom`, imports unchanged; full checks, E2E and focused browser checks passed locally). Checked on the live site (read-only): the web bundle has `/verify-email`, and the API serves the confirmation route.
- **Curated demo data live (2026-12-02):** the dataset seeded on 2026-11-25 was replaced with `pnpm demo:purge` and `pnpm prod:seed`, after a full rehearsal on Docker QA (production-like data, purge, seed, checks of order, fields, photos, applications, preserved records and the audit chain). No backup was taken first (the owner's decision). Read-only check of the public listing afterwards: the 14 demo pets in the intended order (Bello, Daisy, Mila, Oscar, Bella, Rex, Luna, Max, Nala, Toby, Maxi, Kiki, Coco, Pip), with species, age, description, breed, sex and status matching `demo-data.ts`, and all 18 photos loading from Cloudinary; the smoke-test "Rex" (2026-11-18, adopted) follows them. The purge keeps all accounts, so the four demo accounts (confirmed as pre-verification accounts, so no emails were sent), the admin and the smoke-test account are unchanged. The owner reported the seed's result (4 users, 14 pets, 13 applications); accounts and applications aren't public, so only the pets were checked independently, and their statuses (7 pending; Maxi and Oscar adopted) match the application outcomes.
- **Form validation on blur (2026-12-03, requested by the owner during the freeze; on `develop`, not released):** `useFormValidation` now checks a field when it is left, before any submit, instead of only after the first submit; untouched fields stay clean, and a blur during a pointer press is checked after the click so Submit/Cancel clicks aren't lost. Applies to all six forms using the hook (sign-in, registration, pet create/edit, application, rejection reason, messages); rules in [design-system.md](design-system.md) "Form validation and errors", manual case UI-005.
- **Pet discovery (2026-12-03, requested by the owner during the freeze; on `develop`, not released):** cards show the listing date; sorting by listing date, name or age in both directions (ties: newest listing); a collapsible "More filters" panel (sex, good with children/dogs/cats with AND, age range, minimum time alone) with removable chips and "Clear all"; `GET /api/pets` accepts `sex`, `goodWith`, `ageMin`, `ageMax`, `aloneTime`, `name-desc` and `age-desc`. Pagination stays (assessed against load-more, infinite and virtual scrolling: the 12-per-page URL state, Back button, footer access and screen-reader behaviour already work, and the dataset is small); a page change now scrolls to and focuses the top of the results. No new index or dependency. Rules in [requirements.md](requirements.md) "Browsing and searching pets". The manual QA cases (PETS-002) weren't updated: the owner asked not to touch the QA documents in this task.
- **Pet location (2026-12-03, requested by the owner during the freeze; on `develop`, not released):** every pet has a city from a fixed list of 25 Serbian cities (`PET_LOCATIONS`, ASCII ids, names translated). Required in the create/edit input and form; shown on cards and the pet page; `GET /api/pets?location=<id>` is an exact-match filter in the main filter row, with a chip. Pets listed before this have no location (`null`): it is left out of cards and pages, they never match the filter, and editing one requires choosing a city. No migration. The demo data now spreads its 14 pets over Belgrade (5), Novi Sad (3), Niš (3), Kragujevac (2) and Pančevo (1); the seed sends the location and refuses an API that doesn't validate it. The manual QA cases weren't updated (owner's instruction for this task).
- **My pets search and adopted-pet editing (2026-12-03, requested by the owner during the freeze; on `develop`, not released):** My pets has a name search (debounced), a status filter and date/name sorts, kept in the URL with chips, page 1 on change and separate empty states for "no pets" and "no matches"; `GET /api/pets/mine` accepts `search`, `status` and `sort` (`MY_PETS_SORT_OPTIONS`). Adopted pets are read-only for everyone: the API refuses details and photo changes with 409 `PET_ADOPTED` in the same atomic update (stale forms included); the web disables Edit with the reason and replaces the edit form with it. No admin exception, no lifecycle change, no migration. Rules in [requirements.md](requirements.md) "Posting and managing pets". The manual QA cases weren't updated (owner's instruction for this task).
- **First maintenance session (2026-11-19; details in the owner's local notes, `docs/learning/`, which aren't in the repository):**
  - 2FA (authenticator app) on Atlas, Cloudflare, Render, Cloudinary, GitHub and UptimeRobot.
  - A read-only Atlas database user for backups.
  - Two manual `mongodump` archives on the owner's PC, outside the repository: one before the admin grant, one after.
  - A restore drill of the first archive into a local `restore-drill` database passed: collections, counts, indexes, `validate`, `audit:verify`. The drill database was dropped afterwards.
  - First admin granted with `pnpm admin:grant` (dry run first). The admin area and audit log were checked in the browser, and `/api/admin/*` returns 401 without sign-in.
  - Two UptimeRobot monitors, every 5 minutes: Render `/api/health` and the site's `/api/ready`.
  - The temporary Atlas IP entry was removed.
- **Not yet done:**
  - a backup of the current data: the newest is from 2026-11-19, before both demo seeds;
  - after the location release is deployed: the live demo pets have no location (the seed keeps existing pets unchanged), so they show none and the city filter finds nothing until the demo data is replaced again (`pnpm demo:purge`, then `pnpm prod:seed`, as on 2026-12-02; the owner's decision and run);
  - an off-machine copy of the backups (they exist only on the owner's PC);
  - scheduled backups;
  - a backup of the Cloudinary photos;
  - on the live site: the 403 check for a signed-in non-admin (covered by tests), the photo-deletion check and the rate-limit check.

**Phase (from 2026-12-02): announcement preparation, scope frozen.** Until the owner lifts the freeze: no new features, refactoring, dependency upgrades, technology migrations, infrastructure changes, UI polish or broad documentation rewrites. Only small fixes for clearly identified problems that would materially affect the demo, security or basic usability; anything larger is recorded here and waits until after the announcement. Open operational work is listed under "Next steps"; the items before real users are B5 and B6 in production-readiness.md.

## What exists

Rules are in [requirements.md](requirements.md); structure and flows in [architecture.md](architecture.md).

- **Pets:** public, paginated list with name search, species/status filters, profile-fact filters (sex, compatibility, age range, time alone) and whitelisted sorts (state in the URL); details; create, full-replacement edit and delete for the owner only (delete blocked by pending or accepted applications); profile facts (sex, breed, compatibility, time alone); up to 5 photos per pet with a main photo, re-encoded server-side; "My pets".
- **Adoption applications:** apply, withdraw, accept and reject through a shared state machine; every change in a transaction that locks the pet; unique indexes as the final guarantee; paginated applicant and owner views. Rejecting requires a reason that the applicant sees with the application; owners see a pending-application count on the account menu and can filter to pending applications (2026-11-26).
- **Accounts:** registration and sign-in with server-side sessions, Argon2id, rate limits; account menu; sign-in redirects that return to the original page.
- **Messaging and profiles:** one conversation per pet and interested user, visible only to the two participants; public profiles with name, join date and listed pets (signed-in users only).
- **Administration:** admin role (first admin via `pnpm admin:grant`), user suspension, hiding listings, read-only application oversight, statistics, and a hash-chained audit log checked by `pnpm audit:verify`.
- **Cross-cutting:** English and Serbian UI; stable API error codes translated in the web app; route error boundaries; structured JSON logs with request ids; `/api/health` and `/api/ready`; security headers; per-user and per-IP write limits.
- **Environments:** local development, Docker QA (`pnpm qa:*`) and E2E (README, "Running the app").
- **Tests:** API (Vitest + Supertest, in-memory replica set), web (Vitest + Testing Library), E2E (Playwright against a production build, including axe WCAG A/AA scans of representative pages with a Markdown report and annotated screenshots, added 2026-11-26); CI runs a production dependency audit, lint, typecheck, tests, builds and E2E.

## Open issues

Deployment and launch blockers, recommendations and decisions D1–D6 are in [production-readiness.md](production-readiness.md). Smaller known issues:

- **Cold start through the proxy:** while Render Free sleeps, requests through the Pages Function get Render's immediate HTML `502` (`x-render-routing: no-deploy`) and don't wake the service. A direct request to the Render host does wake it (seen 2026-11-18 and 2026-11-19). **Decided 2026-11-19: keep-awake.** The UptimeRobot monitor on Render `/api/health` (every 5 minutes, under Render's 15-minute idle limit) keeps the API awake. This replaces the earlier "no keep-awake pings" decision. A retry in the Function was rejected for now: proxied requests don't wake Render, so retrying alone wouldn't help, and the cause is unknown. Request bodies are also streamed (up to 25 MB), so a POST can't be replayed without buffering it. Cost: one always-on service uses about 720–744 of the workspace's 750 free instance hours a month, so it must stay the only free Render service (check Render's usage page). If the hours run out, the service is suspended until the month ends. Revisit if a second free service is added or the monitor is removed.

- **Photos:** uploads are buffered in memory (5 MB each); a crash between writing a file and the database update can leave an orphaned file (no cleanup job).
- **Rate limits** are in memory: they reset on restart, aren't shared between instances, and users behind one IP share the per-IP budgets.
- **Accounts:** registration reveals whether an email exists (409); no "sign out other sessions" or idle timeout (fixed 7-day sessions); no `argon2.needsRehash` upgrade path. `argon2` 0.45.1 is deprecated for writing the hash parameters in the wrong order (`m,p,t`); 0.45.2 fixes it and still verifies existing hashes. Upgrade after the announcement.
- **CI:** the E2E job failed once on `82fc470` (2026-12-02) for a reason never identified (the log needs a GitHub sign-in); it passed locally and on every later run. If it recurs, read the failing test in the run log before changing anything.
- **Privacy by design:** applicants' emails are visible to the owners of pets they applied for; member names are visible to signed-in users.
- **Code health** (see the audit notes in "Architecture notes" below): mixed `@/…` and relative imports in the web app.
- **Not verified by hand:** the account menu with a screen reader and on a touch device; forms on a phone.
- **Accessibility coverage is automated only** (2026-11-26): the axe scans found no WCAG A/AA violations on the covered states, which is not conformance. Not scanned: the pet form with photos, conversations with messages, owner application decisions, profiles, the other admin pages and the Serbian UI. axe left two items for manual review (colour contrast behind the open account menu; Radix focus guards in dialogs), and keyboard, screen-reader, zoom/reflow and focus-order checks are still manual.

## Architecture notes (2026-11-16 audit)

Recorded so they aren't rediscovered; none blocks deployment.

- **Nx:** module boundaries aren't enforced (`depConstraints` allow `*` → `*`; `web` and `web-e2e` have no tags). With one shared library the risk is small; add `scope:web` / `type:app` tags and real constraints when a second library appears. Leftover generated config: the `nx-release-publish` target on the API, `@nx/react/router-plugin` in `nx.json` (the web app is a Vite SPA, not React Router framework mode), and dev dependencies that may be unused (`@babel/*`, `@swc/*`, `ts-node`). Check each before removing.
- **Web:** `features/auth/utils/set-current-user.ts` imports every feature's query keys, so `auth` and the other features import each other. It works; if it grows, move identity-change cache clearing into `app/` or give per-user keys a common prefix. API modules are one file per endpoint in `pets` and one file per feature elsewhere; leave as is unless a feature is reworked. The largest page, `pet-form-page.tsx` (~590 lines), is the first candidate for extracting a hook if it changes again.
- **API:** organised into `features/`, `core/` and `scripts/` (architecture.md §2c). `MAX_PAGE` and the `page`/`pageSize` fields are repeated in four `*.schema.ts` files; kept on purpose, because the defaults and limits differ per list and each schema reads on its own. `pet.controller.ts` queries `PetModel` directly once (`requirePetImageCapacity`). The admin application list (`listAllApplications`) stays in `application.service.ts` on purpose: it shares that file's projections and summary mappers with the applicant and owner lists, just as `listAdminPets` builds on `listPets`. The feature that owns the data owns its queries; admin adds access, audit and extra fields.

## Next steps

**Before the announcement (the owner's final check):**

1. Tag the release on `origin/master` (`v1.2.0`; deployment.md "Releasing", step 3).
2. A fresh Atlas backup of the current data (see "Not yet done" above).
3. One real confirmation email through Brevo with a plus address, if not done yet (from the owner's own address, so it may land in spam); then the link opens `/verify-email`.
4. In the browser: sign in as a demo account; the listing shows two "Rex" (Ana's and the adopted smoke-test listing), by design.
5. The old demo photos are gone from Cloudinary: the purge prints "Photos deleted: N of N" (23 expected), or check the media library.
6. Manual QA cases for email confirmation are still to be written (none in `manual-qa-test-cases.csv`).

**Done (2026-12-02): email confirmation, released.** Built in six phases (2026-11-27 to 2026-12-01):

- Phase 1: users have `emailVerifiedAt` (new: `null`; older users without the field count as confirmed, so no migration), and the auth responses (`register`, `login`, `/auth/me`) and the admin user list include `emailVerified`. Sign-in works as before.
- Phase 2: `core/email/` (`EmailSender`, chosen by `EMAIL_DRIVER`): memory (API tests), outbox files (development, QA, E2E) and Brevo's HTTPS API (provisional provider: Render Free blocks SMTP, and `pages.dev` has no DNS for a sending domain). The Brevo driver has only been tested against a mocked `fetch`; real delivery is unverified.
- Production refuses to start without `EMAIL_DRIVER=brevo`, `BREVO_API_KEY` and `EMAIL_FROM` ([`.env.render.example`](../.env.render.example)); they are set on Render. The self-hosted reference (`docker-compose.prod.yml`, `.env.production.example`) doesn't pass them yet.
- Phase 3 (2026-12-01): verification tokens, the email at registration, the confirm and resend endpoints, their rate limits and a daily email cap (architecture.md §3a).
- Phase 4 (2026-12-01): `requireVerifiedEmail` refuses new listings, applications and messages from unconfirmed users (403 `EMAIL_NOT_VERIFIED`; architecture.md §3a). E2E users confirm through the outbox email.
- Phase 5 (2026-12-01): `pnpm users:verify <email>` (operator command, audited); `dev:seed` and `qa:seed` confirm their accounts with it; QA writes emails to `/tmp/pet-adoption-outbox` in its API container. Checked with the real commands against throwaway local servers, the production flow included (pointed at a local API). The Docker QA stack ran it on 2026-12-02 (the demo-data rehearsal: `qa:seed` confirmed the accounts with `users:verify`).
- Phase 6 (2026-12-01): the `/verify-email` page, resending, the notice for unconfirmed users, `EMAIL_NOT_VERIFIED` in the forms, and `en`/`sr` texts. The toast text contrast was fixed the same day (success 4.25:1 → 4.8:1, error 4.35:1 → 4.7:1).
- A new production seed takes two confirmed runs (register, then `users:verify` by the operator, then the rest), and registering `@demo.example.com` sends emails that bounce. Not needed now: the live demo accounts predate verification and count as confirmed.

**Done (2026-12-02): curated demo data on the live site.** Production had been seeded on 2026-11-25 with that day's dataset (not recorded at the time). The seed only adds, so the replacement was: `pnpm prod:seed` (dry run), `pnpm demo:purge` (dry run: 14 pets, 13 applications, no conversations, 23 photos, no problems), `pnpm demo:purge --yes --confirm-database=<host/db>` with the Cloudinary settings, then `pnpm prod:seed --confirm-prod --confirm-host=<host>`. How each command decides what to touch: the headers of `purge-demo.ts` and `seed-demo.ts`. `DEMO_PASSWORD` stays the same for any rerun. The demo photos are licensed Pexels images (`demo-images/sources.json`).

**Earlier (2026-11-19):** done in the first maintenance session: admin, first backup and restore drill, 2FA, monitoring.

1. ~~Decide on keep-awake~~: decided 2026-11-19, keep the UptimeRobot ping (see "Open issues"). Check Render's free-hour usage once at the end of November.
2. **Off-machine copy of the backups:** an encrypted `.7z` (AES-256, `-mhe=on`) to a personal cloud account or a USB drive kept apart from the PC.
3. Remaining checks on the live site: photo deletion in Cloudinary, the per-IP limit, and optionally the 403 for a signed-in non-admin (with a second account).
4. ~~Document the managed deployment in the repository~~: done 2026-11-25 as deployment.md "Live demo" (releases, smoke test, rollback, backup and restore drill); production-readiness.md now points to it.
5. Automate backups (nightly, encrypted, off-site) plus a Cloudinary export. Then the demo polish: a cold-start hint, a demo notice, demo listings, README screenshots.
6. Before inviting real users: B5 (a privacy notice naming the hosting providers) and a decision on B6 (password reset).

Before every release, take a manual backup (M10) first.

## Developer notes

- **MongoDB must be a replica set.** `docker compose up -d` runs a single-node set `rs0` on host port 27018; its health check initialises it on the first start. Docker Desktop must be running before the API starts.
- **Leftovers from removed environments** (the old Docker app stack and demo environment, removed 2026-10-28) may still exist locally: the database `pet-adoption-demo`, `tmp/demo-uploads/`, the volume `pet-adoption-system_uploads_data` and old `pet-adoption-api` / `pet-adoption-web` containers. Remove them by hand if wanted (`docker compose down --remove-orphans`, without `-v`).
- **`env.ts` resolves `.env` relative to the working directory.** Nx loads `apps/api/.env` into its tasks, E2E starts the API from the repo root, and Docker passes variables directly, so every documented workflow works; a file-relative path would differ between `src/` and the bundle.
