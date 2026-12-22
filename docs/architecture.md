# Architecture

How the **current** implementation works (reviewed against the code on 2026-11-16; §1, §2a, §2b, §5 "Messages and notifications", §6 "Docker QA stack" and §7 re-checked on 2026-12-04; §4 "Reports" and §5b on 2026-12-10). The diagrams are in [diagrams/](diagrams/README.md), indexed by feature, question and type; each section below links to its own. For user-facing rules, see [requirements.md](requirements.md); for status and open issues, see [progress.md](progress.md); for the hosted demo, see §6 "Hosted demo"; for the self-hosted alternative, see [deployment.md](deployment.md); for conventions, see [../CLAUDE.md](../CLAUDE.md).

Reading order for a newcomer: §1 (what runs where), §7 (how the Nx workspace is split), §2a and §2b (one request from the page to the database), §3 (sessions and roles), §5 (the adoption and messaging workflows), §6 (the environments).

## 1. System architecture

The hosted demo uses the same apps with a proxy in front of the API, a hosted database, Cloudinary for photos and Brevo for email (§6, "Hosted demo").

Diagram: [System overview](diagrams/system.md#system-overview). Local development, Docker QA, E2E and the hosted demo: [Environments](diagrams/environments.md).

- **Two separate apps.** Locally, the frontend calls the API directly at `VITE_API_URL` (read at build time); there is no Vite or nginx proxy. Section 6 shows how they run in Docker QA, in E2E tests and in the hosted demo, where `VITE_API_URL=/api` goes through a proxy on the same origin. Ports 4200 and 3333 are different *origins* but the same *site*, so the API enables CORS with `credentials: true` and the `SameSite=Lax` session cookie still flows.
- **The shared library has no runtime dependencies.** It holds the API contract (`Pet`, `User`, `ApiErrorResponse`, input types, allowed values, length limits). Each app keeps its own zod schemas; the API's are checked against the shared types with `satisfies`.
- **One database connection.** The session store reuses Mongoose's MongoDB client instead of opening a second one (`features/auth/session.ts`).
- **Admins are created outside the API.** `pnpm admin:grant <email>` connects to the database directly and uses the same `changeUserRole` service as the admin area (§3c, §5b). No HTTP route can create the first admin. The command-line tools load only `core/config/env-file.ts` (`MONGODB_URI`, optional `AUDIT_HMAC_KEY`), not the web server's `core/config/env.ts`, so they don't need `SESSION_SECRET` or `CORS_ORIGIN`.
- **Photos are files, not database data.** A pet stores up to 5 storage keys in `images`; the API returns `images: [{ _id, url }]` and `imageUrl` (the first photo) built by the storage.
  - **Storage:** `core/storage/` defines a small `FileStorage` interface (`save`, `delete`, `publicUrl`). `STORAGE_DRIVER` (`core/config/storage-config.ts`) picks the implementation at startup:
    - `local` (the default; development, Docker QA, E2E): files on disk under `UPLOADS_DIR`, served by the API at `/uploads` with `nosniff` and long-term caching.
    - `cloudinary` (the hosted demo, whose disk is wiped on restart): signed uploads and deletes through Cloudinary's REST API (`cloudinary-file-storage.ts`, no SDK); `publicUrl` points to Cloudinary's CDN, so browsers load photos from there and the API doesn't mount `/uploads`. The three `CLOUDINARY_*` values are checked at startup, and the API secret never leaves the server.
  - **Upload:** `POST /api/pets/:id/images` checks sign-in, the per-user upload rate limit, ownership and free photo slots first, then parses multipart with `multer` (in memory, at most 5 files of 5 MB in the field "images"). Each file must be JPEG, PNG or WebP by its bytes; `processPetImage` (sharp) then checks the header (≤ 40 MP, not animated), decodes it and re-encodes it in the same format without metadata (EXIF/GPS, XMP, ICC), with EXIF rotation applied and at most 2000 px. At most 2 images are processed at once per process. Only the re-encoded files are stored, under random names (written as a hidden temp file, then renamed): all of them or none.
  - **The 5-photo limit is part of the update query** (`$expr` on the array size), so simultaneous uploads can't exceed it.
  - **New files are written first;** files are deleted only after the database no longer points to them. A failed database write removes the new files. Keys are never reused, so a file belongs to exactly one photo.
  - **Deleting:** `DELETE /api/pets/:id/images/:imageId` removes one photo. Deleting the pet removes all its photos too, after the transaction.
  - **Kept for existing clients:** `PUT /api/pets/:id/image` replaces all photos with one; `DELETE /api/pets/:id/image` removes all.
- **Email goes through one small interface.** `core/email/` defines `EmailSender` (`send({ to, subject, text, html })`, which resolves with a receipt id). Application code uses `emailSender` from `core/email/index.ts`, and `EMAIL_DRIVER` (`core/config/email-config.ts`) picks the implementation at startup:
  - `brevo` (production, where it is the only driver allowed and is required): Brevo's transactional HTTPS API with the built-in `fetch` (Render's free instances block SMTP), a 10-second timeout, and `BREVO_API_KEY`/`EMAIL_FROM` checked at startup. Failures are `EmailDeliveryError`s that contain only the kind of failure, the HTTP status and Brevo's error code.
  - `outbox` (the default in development, QA and E2E): one JSON file per email in `EMAIL_OUTBOX_DIR` (default `apps/api/outbox`, git-ignored and kept out of Docker builds; E2E uses a temporary directory, QA `/tmp/pet-adoption-outbox` in its API container: writable for the non-root user and not under the public `/app/uploads`), written under a temporary name and then renamed. File names are the time plus a UUID.
  - `memory` (the API tests only; `test/setup.ts` sets it): kept in memory, read with `sentEmails()` from `test/email-capture.ts`, cleared after each test.
  - A daily cap wraps the driver (`daily-capped-email-sender.ts`, 250 attempts per UTC day). It is a soft safeguard below the provider's quota: the count is in process memory, so a restart resets it.
  - Drivers write no logs. Callers log only the receipt id, never recipients, contents or links.
- **A replica set is required.** Adoption decisions use transactions, which a standalone MongoDB rejects, so `connectDatabase` refuses to start without one.
  - **Development:** `docker-compose.yml` runs a single-node replica set.
  - **Tests:** an in-memory replica set (`mongodb-memory-server`, `test/global-setup.ts`).

## 2. Request lifecycle

### 2a. Frontend

**Layers.** Every page uses the same path to the API. Data is fetched in components with TanStack Query; React Router only chooses the page.

Diagram: [Web app layers and state](diagrams/request-lifecycle.md#web-app-layers-and-state).

- **Pages and components** call `useQuery` / `useMutation` directly with the feature's API functions; `hooks/` holds only queries several components share (`useCurrentUser`, `usePendingApplicationCount`, ...). Components never import axios; they import `ApiError` only to check error codes.
- **The current user** is the query `['auth', 'me']`. Every identity change (sign-in, sign-out, a 401, suspension) goes through `setCurrentUser` (`features/auth/utils/set-current-user.ts`), which also removes every per-user cache.

**Example: saving the pet edit form** (`PUT /api/pets/:id`, `features/pets/pages/pet-form-page.tsx`).

Diagram: [Saving the pet edit form](diagrams/request-lifecycle.md#saving-the-pet-edit-form).

- **React Router only picks the page component.** There are no route loaders or actions; data is fetched inside components with TanStack Query.
  - **Keys:** `petQueryKeys.list(query)` = `['pets', 'list', { search, species, status, country, locality, sex, goodWith, ageMin, ageMax, aloneTime, sort, page, pageSize }]`, `petQueryKeys.detail(id)`, `petQueryKeys.countries()` and `petQueryKeys.localities({ country, q })` (`q` is the locality key of the typed text, so spellings with one key share an entry; 5-minute stale time; under `['pets']`, so saving a pet refreshes them), `applicationQueryKeys.mine(query)` / `.received(query)` = `['applications', 'mine' | 'received', { page, … }]`, `conversationQueryKeys` (`['conversations', 'list' | 'detail' | 'messages', …]`), `userQueryKeys` (`['users', 'profile' | 'pets' | 'ratings', id, …]`), `notificationQueryKeys.all` (`['notifications']`, list and unread count in one response; 30 s stale time, refetched on focus, navigation and opening the panel) and `['auth', 'me']`. Application, conversation, notification, profile, "My pets" and admin data are removed on every identity change (`setCurrentUser`). Invalidating `['pets']` refreshes every list and detail.
  - **The pet list keeps its state in the URL** (the `GET /api/pets` parameter names, defaults left out) through `useSearchParams`, so Back and shared links restore it. Search is debounced by 300 ms, and any change other than the page resets to page 1. `features/pets/utils/pet-list-params.ts` is the one place that parses (invalid values fall back to defaults), serializes, builds the API query and lists the active filters as chips; a new filter is added there, in `PetListQuery` and `petListQuerySchema`/`toPetListFilter`, plus one control. A page change scrolls to and focuses the result count, so a phone user doesn't land at the bottom of the next page.
  - **Which kind of state goes where:** data the API owns goes in TanStack Query; state that should survive Back, reloads and shared links goes in the URL; temporary UI state that components on different routes share goes in a Zustand store; everything else stays in component state. There is no React Context.
  - **The comparison shortlist is the only Zustand store** (`features/pets/stores/pet-shortlist-store.ts`; rules in requirements.md "Browsing and searching pets"). It holds the picked pet ids (at most 3, in the order picked) and `toggle`, `remove` and `clear`, in memory only: no persistence middleware, nothing in local or session storage. Components subscribe through selectors, so each re-renders only when its part changes: `CompareToggleButton` (on `PetCard` when the list passes `canCompare`, and on the pet page) reads whether its pet is picked and whether the list is full; `PetShortlistTray` (in the app shell, after `<main>`, `sticky bottom-0`) reads the ids. The store holds no pet data: the tray and the comparison page load pets with `usePetsById`, one `petQueryKeys.detail(id)` query per id, which are the pet page's cache entries. `setCurrentUser` empties it with `usePetShortlistStore.getState().clear()` (Zustand's API outside React).
  - **`/compare?ids=a,b` reads its pets from the URL, not from the store** (`features/pets/utils/compare-params.ts` keeps valid, unique ObjectIds, at most 3), so a shared or reloaded link works with an empty shortlist. Removing a pet there replaces the URL (Back would otherwise show a pet the shortlist no longer has) and calls the store's `remove`. A 404 (deleted, or hidden from this viewer) shows only "no longer available".
- **Errors are handled in four places:**
  - The Axios response interceptor (`lib/api-client.ts`) turns every failure into an `ApiError`, including network errors (`NETWORK_ERROR`, status 0).
  - The query client (`app/query-client.ts`) applies the cross-cutting rules: no retries on 4xx, a toast for mutation errors and background-refetch errors, and the user reset to `null` on `UNAUTHENTICATED`.
  - Pages show inline and field errors; the form above opts out of the toast with `meta.skipGlobalErrorToast`.
  - Render errors are caught by two route `errorElement`s (`app/route-error-page.tsx`, wired in `app/router.tsx`): one around all pages, so the header stays usable, and a full-page one in case the shell itself fails. The page shows no error details and offers "Reload page" and "Back to pets". It doesn't catch errors in event handlers or async code; those go through the query client above.
- **The UI hides what the API would refuse; the API stays authoritative.**
  - `isPetOwner(pet, currentUser)` decides whether Edit and Delete are shown.
  - The form redirects signed-out users to `/login` with `state.from`, and login sends them back. This also happens when a save returns 401, because the global handler clears the current user.

### 2b. API middleware pipeline

Diagrams: [API middleware chain](diagrams/request-lifecycle.md#api-middleware-chain) (every request) and [Guards on a route](diagrams/request-lifecycle.md#guards-on-a-route) (inside a feature router, with a table of the guards each route uses).

- **Logging and request ids.** `requestLogger` runs first. It gives every request a server-generated UUID (returned as `X-Request-Id`; a client-sent one is ignored) and runs the rest of the request in an `AsyncLocalStorage` context, so any log line written while handling it (error handler, storage, audit, readiness) carries the same `requestId`. The logger (`core/logging/logger.ts`) writes one JSON object per line to stdout, with explicitly chosen fields only.

- **Controllers stay thin.** They read params and session, call a service, and map "not found" to `NotFoundError`. Services hold the database access.
- **Errors leave through one place.** Every error, including rate-limit, validation and origin errors, reaches `errorHandler`. Response bodies are always `{ code, details? }`; the web translates `code`.
- **Not every route has every step.**
  - Body validation runs only on routes with a JSON body (`POST /pets`, `PUT /pets/:id`, `POST /pets/:petId/applications`, `POST /pets/:petId/conversations`, `POST /conversations/:id/messages`, `POST /applications/:id/reject`, `POST /applications/:id/rating`, `POST /users/:id/reports`, `POST /pets/:id/reports`, `POST /auth/register`, `POST /auth/login`, `POST /auth/email-verification/confirm`, `PUT /admin/users/:id/role`, `POST /admin/users/:id/suspend`, `POST /admin/pets/:id/hide`, `POST /admin/reports/:id/resolve` and `…/dismiss`).
  - `requireAuth` runs on `GET /pets/mine`, on pet create, update, delete and photo routes, on every application, conversation, notification, rating and report route, on the profile routes and on resending the confirmation email, *before* validation, so anonymous requests get 401 whatever the body.
  - `requireAdmin` is mounted on the whole `/api/admin` router (`router.use`), so it also runs for admin paths that match no route: access is denied by default. The admin rate limits run right after it (§5b).
  - Rate limiting runs on `register`/`login` (per IP and per IP+email; new accounts also per IP and day), on confirming an email address (per IP), on every admin request (per admin account), on every other change after `requireAuth` (per user, six kinds with a burst and a daily window), and on all changes outside `/api/auth` per IP before the body is read; of the reads, only the locality suggestions have a limit (per IP). Values: `USER_WRITE_LIMITS` / `WRITES_PER_IP` / `LOCALITY_SEARCHES_PER_IP` in `core/middleware/rate-limit.ts`.
  - Photo uploads (`POST /pets/:id/images`, `PUT /pets/:id/image`) check the upload rate limit, then ownership (and free slots), before `multer` reads the multipart body. At most 2 images are processed at once per API process. The controller then runs `processPetImage` (magic bytes → `sharp` header check, ≤ 40 MP → re-encode without metadata, EXIF rotation applied, ≤ 2000 px) before anything is stored; the uploaded bytes are never saved.
- **Ownership is enforced in the query itself:** `findOneAndUpdate` / `findOneAndDelete` with `{ _id, owner: userId }`. When nothing matches, a second `exists` check decides between 403 `NOT_PET_OWNER` and 404 `PET_NOT_FOUND`. Pets are public, so this reveals nothing private.
- **`GET /api/pets` is paginated.** The query string is validated by `petListQuerySchema` (through `parseInput`), giving the same `VALIDATION_FAILED` errors as bodies.
  - **Parameters:** a name search (case-insensitive and escaped); `species`, `status`, `country` (a code from `COUNTRY_CODES`) and `sex` (`male`/`female`) filters; `locality` (free text up to 80 characters, normalized with `toLocalityKey` and matched exactly against the stored `location.localityKey`; only with `country`, otherwise 400 `VALIDATION_FAILED` on `locality`; an old `location` parameter is ignored like any unknown one); `goodWith` (one comma-separated parameter of `children`, `dogs`, `cats`; every listed target must be `yes`); `ageMin`/`ageMax` (inclusive, 0–100; an inverted range just matches nothing); `aloneTime` (`short`/`part-day`/`full-day`, meaning at least that long); a whitelisted `sort` (`newest` (default), `oldest`, `name`, `name-desc`, `age`, `age-desc`); `page` (at most 10,000) and `pageSize` (default 12, at most 50). Like the others, a repeated `goodWith` is rejected.
  - **How the query runs:** `toPetListFilter` (`pet.service.ts`) builds one filter (AND between parameters) that applies before `skip`/`limit`, and `countDocuments` uses the same filter. Name and age sorts break ties by newest listing, then `_id`. The admin pet list shares the schema and service, so it accepts the same parameters.
  - **Response:** `{ items, page, pageSize, totalItems, totalPages }`.
- **`GET /api/pets/countries`** returns `{ items }`, the sorted country codes of visible listings (`distinct`, filtered to known codes), for the list's country select. **`GET /api/pets/localities?country=RS&q=…`** returns up to 10 `{ key, label }` suggestions from visible listings in that country whose key has a word starting with the key of `q` (`(^|-)` + the escaped key): one per key, labelled with its most common spelling, keys starting with `q` first, then by count and label. It has its own per-IP limit (`LOCALITY_SEARCHES_PER_IP`, 600 per 15 minutes), because the web asks as the user types (debounced 300 ms, from 2 characters). Both routes are registered before `/:id`. No new indexes: at demo scale the scans are cheap; if the list grows, `{ 'location.country': 1, 'location.localityKey': 1, createdAt: -1, _id: -1 }` would serve the locality filter and suggestions, and the country-only filter would need its own `{ 'location.country': 1, createdAt: -1, _id: -1 }` (decide from `explain()`).
- **`GET /api/pets/mine`** (signed in) returns the session user's pets, every status and hidden ones included, paged like the profile list (`myPetsQuerySchema`: `search`, `status`, `sort` from `MY_PETS_SORT_OPTIONS` = newest/oldest/name/name-desc, default newest, `page`, `pageSize`; any other parameter, such as `owner` or the public list's filters, is ignored). Search and status reuse the public list's filter builder; the owner is set after it, from the session. It shares `listPetsByOwner` with `GET /api/users/:id/pets` (scope `all` vs. `listed`). The route is registered before `/:id`. Web: `petQueryKeys.minePage(query)` = `['pets', 'list', 'mine', query]`, under `lists()` so the delete button's list update covers it; removed on identity changes.
- **The application lists are paginated the same way** (`page`, `pageSize` default 10, at most 50; newest first with `_id` as tie-breaker). `/applications/mine` is scoped to the session user as applicant; `/applications/received` to the session user as `petOwner`. `/mine` also takes `pet=<id>`, which the pet page uses to fetch only that pet's newest application. `/received` also takes `status=<status>`: the owner's pending count is `totalItems` of `?status=pending&pageSize=1` (query key `applicationQueryKeys.pendingCount`, refreshed by invalidating `applicationQueryKeys.all` after every action), so no counter is stored. `POST /applications/:id/reject` takes `{ reason }`, written in the same conditional `pending → rejected` update; `accept` and `withdraw` take no body.

### 2c. API code organisation

```text
apps/api/src/
  main.ts  app.ts  listen.ts   process start, middleware order and router mounting, listening
  features/                    one folder per API area; each router is mounted in app.ts
    admin/                     /api/admin: stats, users, listings, applications, reports, audit log
    applications/              adoption applications (state machine use, transactions)
    auth/                      password sign-in, sessions, requireAuth / requireAdmin, Argon2
    conversations/             conversations and messages
    notifications/             in-app notifications (written by the other features' services)
    pets/                      listings and photos (pet-image.ts: upload processing; pet-view.ts: response shape)
    ratings/                   ratings after accepted applications, profile summaries
    reports/                   members' reports of members and listings (filing only; admins decide them in admin/)
    users/                     identity (UserModel, toPublicUser) and public profiles
  core/                        infrastructure with no business rules
    config/ email/ errors/ logging/ middleware/ storage/
  scripts/                     command-line tools run with tsx, not part of the bundle
    admin/                     admin:grant / admin:revoke, users:verify, audit:verify
    demo/                      dev:seed / qa:seed / prod:seed, demo photos
    qa/                        the Docker QA stack (qa:up, qa:reset, ...)
  test/                        shared test setup and helpers
```

- **Files are `<entity>.<role>.ts`** (`pet.routes.ts`, `pet.controller.ts`, `pet.schema.ts`, `pet.service.ts`, `pet.model.ts`), with specs next to them. A feature has only the roles it needs: `users` has no input schema of its own, and `auth` has no user model of its own (it uses `users`). Feature-specific helpers get a descriptive name in that feature (`pet-image.ts`, `user-role.service.ts`).
- **Roles:**
  - *routes*: the path and the middleware order (auth, rate limit, `validateBody`) before `asyncHandler(controller)`;
  - *controller*: reads params, query (`parseInput`) and the session user, calls a service, picks the status code;
  - *service*: database access, business rules and transactions;
  - *model*: the Mongoose schema and indexes;
  - *schema*: zod input validation, checked against the shared types with `satisfies`.
  - One known exception: `pet.controller.ts` queries `PetModel` directly in `requirePetImageCapacity`.
- **Features stay flat.** A subfolder is worth it only for a sub-area with several files of its own, never one per layer. The admin audit log is two files (`admin-audit.model.ts`, `admin-audit.service.ts`), so it stays in `admin/`.
- **Dependencies point one way.** Features may use each other where the domain needs it (admin works on users and pets; applications and conversations lock pets with `lockPet`). Production code in `core/` imports no feature; some core specs create pets or applications to test against real data. Scripts may use both. Types shared with the web app belong in `packages/shared/models`.
- **`core/middleware/rate-limit.ts`** names one limiter per kind of write, but imports nothing from the features: all limits stay in one file so they can be reviewed together.
- **Where a new file goes:** used by one feature → that feature; a technical concern without business rules that several features use → `core/`; run by hand → `scripts/<group>/`; a type both apps need → the shared library.

## 3. Authentication flow

Email and password with **server-side sessions**. The browser only holds an opaque, HttpOnly `sid` cookie; the session data lives in MongoDB.

### 3a. Register / login

Diagram: [Signing in](diagrams/auth.md#signing-in).

Registration (`POST /api/auth/register`) follows the same path with only the per-IP limiters (attempts per 15 minutes, new accounts per day). It runs `registerWithPassword`, which hashes with Argon2id and calls `createUser`. A duplicate email is caught by the unique index and returns 409 `EMAIL_ALREADY_REGISTERED`. On success it calls the same `startUserSession`, so registering signs the user in, and then sends the verification email. A failure there is logged and doesn't fail the registration.

**Email verification** (`features/auth/email-verification.service.ts`; diagram: [Confirming an email address](diagrams/auth.md#confirming-an-email-address)).

- **Token:** 32 random bytes (base64url), valid for 24 hours. Only its SHA-256 hash is stored. The email links to `<CORS_ORIGIN>/verify-email#token=…`: the fragment is never sent to a server. The email is in English and Serbian and contains nothing the user typed.
- **Issuing** (registration and `POST /api/auth/email-verification/resend`, signed in): one transaction locks the user (`lockUnverifiedUser`), deletes the old token and stores the new one; the email goes out after the commit. Concurrent requests run one after another, and the last token is the only valid one; the unique index on `user` backs this up. Resend answers 204, 409 `EMAIL_ALREADY_VERIFIED` (nothing is sent) or 503 `EMAIL_DELIVERY_FAILED` (the user can retry; the previous link no longer works).
- **Confirming** (`POST /api/auth/email-verification/confirm` with `{ token }`, no session needed and none started): one transaction deletes the token if it hasn't expired and sets `emailVerifiedAt` only if it is `null`. The deletion makes it single-use: of simultaneous requests one succeeds (204), the others get 400 `VERIFICATION_TOKEN_INVALID`, like unknown and malformed tokens. An expired token gets 400 `VERIFICATION_TOKEN_EXPIRED` until the TTL index removes it.
- **Web:** `/verify-email` (`features/auth/pages/verify-email-page.tsx`) reads the token from the fragment, keeps it only in component state and removes it from the address bar. It sends it only when the user clicks, so a mail scanner that runs scripts can't confirm an address. `EmailVerificationNotice` (app shell) and `FormApiError` (pet, application and message forms) offer `ResendVerificationEmail`. `EMAIL_NOT_VERIFIED` and `EMAIL_ALREADY_VERIFIED` make `query-client.ts` refetch the current user.
- **Operator command:** `pnpm users:verify <email> [--yes]` (`scripts/admin/verify-user.ts`, `features/admin/user-email.service.ts`) confirms one existing account that can't receive the email. A dry run without `--yes` writes nothing. With it, the confirmation, the removal of any outstanding token and an audit entry (`user.email.verified`, source `cli`) are one transaction. No HTTP route does this.
- **Demo data:** the seeds register through the API, then have the accounts confirmed before creating anything (`scripts/demo/seed-verification.ts`). `dev:seed` (only for the `pet-adoption` database on this computer) and `qa:seed` run the operator command themselves and check the result through `/auth/me`; `prod:seed` stops and lists the commands for the operator.
- **Restrictions:** `requireVerifiedEmail` (`features/auth/require-auth.ts`) answers 403 `EMAIL_NOT_VERIFIED` on exactly seven routes: `POST /pets`, `POST /pets/:petId/applications`, `POST /pets/:petId/conversations`, `POST /conversations/:id/messages`, `POST /applications/:id/rating`, `POST /users/:id/reports` and `POST /pets/:id/reports`. It runs after `requireAuth` (whose one database read already has the state, so confirming applies to the next request) and after the rate limit, before validation. Admins are not exempt. `require-verified-email.spec.ts` lists every write route as restricted or open, so a new one has to be classified.
- **Logs** contain the user id, the receipt id and the kind of failure only.

### 3b. Who am I? / logout

Diagram: [Checking the session and signing out](diagrams/auth.md#checking-the-session-and-signing-out).

- **Session fixation:** `startUserSession` always regenerates the session id. Tests confirm the pre-login cookie stops working.
- **CSRF:** `SameSite=Lax` plus `requireTrustedOrigin`, with no CSRF tokens. Requests without an `Origin` header (non-browser clients) are allowed.
- **Authentication vs authorization.**
  - `requireAuth` (`features/auth/require-auth.ts`) only answers "who is signed in?". It also rejects sessions whose user was deleted or suspended (§3c).
  - Ownership ("may this user change this pet?") lives in the pet service queries.
  - The admin role is checked by `requireAdmin` (§3c). Browsing pets stays public.
- **Separate from the sign-in method:** `startUserSession` and `endUserSession` take only a user id. A future OAuth/OIDC callback would find or create a user and call the same function.

### 3c. Roles and authorization

Table: [Who can do what](diagrams/auth.md#who-can-do-what) (signed out, unconfirmed, confirmed, admin).

- **Two roles:** `user` and `admin` (`USER_ROLES` in the shared library). There is no "shelter" role: anyone signed in can post pets, and owning a pet is a relation to that pet (`pet.owner`), not a role. Admins get no shortcut around ownership or the adoption state machine; on someone else's pet they get the same 403/404 as any user.
- **Where the role comes from:** the `role` field on the user document (default `user`; missing on older users, which counts as `user`). The session stores only `userId`. `requireAuth` reads the user's `role`, `suspendedAt` and `emailVerifiedAt` from MongoDB on **every** request (one query; `requireAdmin` reuses it), so promotion, demotion and suspension take effect on the user's next request without signing in again, and nothing the client sends (body, URL, headers, the cached `/auth/me`) can grant access.
- **Suspended accounts:** `requireAuth` ends the session and answers 403 `ACCOUNT_SUSPENDED`; `/auth/me` ends it and answers 401 (the web shows the user as signed out); sign-in answers 403 `ACCOUNT_SUSPENDED` only after a correct password. Browsing stays public. Admins can't be suspended, so an active admin always remains.
- **Who can change a role or suspension:** only `changeUserRole`, `suspendUser` and `reinstateUser` (`features/admin/user-role.service.ts`), called by the admin endpoints (acting admin from the session) and, for roles, by the `admin:grant` / `admin:revoke` command (no actor; an operator with database access). Registration ignores any `role` field: `registerSchema` strips unknown keys and `createUser` writes only email, name and password hash.
- **The web** shows the Admin link and the `/admin` pages only when `/auth/me` says `role: 'admin'` (usability only). An `ADMIN_REQUIRED` response refetches `/auth/me`, so a demoted admin's UI updates; `ACCOUNT_SUSPENDED` signs the user out in the web; all admin query data is removed on every identity change (`setCurrentUser`).

## 4. Data model

### Implemented

Diagrams: [Data model](diagrams/data-model.md), in four parts: [core adoption](diagrams/data-model.md#core-adoption-users-pets-applications-ratings) (users, pets, applications, ratings), [messaging and notifications](diagrams/data-model.md#messaging-and-notifications), [reports](diagrams/data-model.md#reports), and [accounts, sessions and the audit log](diagrams/data-model.md#accounts-sessions-and-the-audit-log). They show references, statuses and unique indexes; the Mongoose schemas hold every field.

- **Mongoose models:** `USER`, `PET`, `ADOPTION_APPLICATION`, `CONVERSATION`, `MESSAGE`, `NOTIFICATION`, `RATING`, `REPORT`, `ADMIN_AUDIT`, `AUDIT_CHAIN_HEAD` and `ROLE_CHANGE_GUARD` (`features/users/`, `features/pets/`, `features/applications/`, `features/conversations/`, `features/notifications/`, `features/ratings/`, `features/reports/`, `features/admin/`). `SESSION` is the `sessions` collection, managed by `connect-mongo`; it has no Mongoose model.
- **Admin audit log:** written in the same transaction as each change, so a change never exists without its record; refused attempts and list views get their own entry. No update or delete path exists in the app (model hooks refuse them). See §5b for the hash chain and its limits.
- **Hidden pets** (`hiddenAt` set) are left out of `GET /api/pets` and return 404 from `GET /api/pets/:id` except to their owner and admins. The API returns only a `hidden` flag, never who hid it.
- **`owner`, `applicant`, `adopter` and message `sender` come only from the session.** Pets expose the owner as an id only. Applicant name and email are returned only to the owner of the pet.
- **Public profiles** (`GET /api/users/:id`, `GET /api/users/:id/pets`, signed-in users only): `findPublicProfile` reads only `name` and `createdAt` from the database and returns `{ _id, name, memberSince }`, so no private field can leak by accident; the controller adds `ratingSummary` (see Ratings below). The pets list is the owner's pets with `hiddenAt: null` and status not `adopted`. There is no write route under `/api/users` (404 `ROUTE_NOT_FOUND`). The id is the same one pets already expose as `owner`.
- **Conversations** (`features/conversations/`): one per `{ pet, adopter }` (unique index), so contacting the owner again continues it.
  - **Access:** every query is scoped by `{ $or: [{ adopter: me }, { petOwner: me }] }`, so a foreign or guessed id finds nothing (404 `CONVERSATION_NOT_FOUND`, the same as a missing one). Message pages are scoped by conversation too, so a cursor from another conversation reveals nothing.
  - **Views:** `role` (`owner` | `adopter`), the other participant's `{ _id, name }`, a pet summary, and messages as `{ _id, body, fromMe, createdAt }`: no emails and no sender ids.
  - **Writes:** starting (`POST /api/pets/:petId/conversations`) runs in a transaction that starts with `lockPet` and applies the application rules (hidden/missing pet → 404, own pet → 403 `CANNOT_MESSAGE_OWN_PET`, adopted pet → 409 `PET_NOT_AVAILABLE` for a new conversation); replying first updates the participant-scoped conversation (access check and lock in one write), then inserts the message, in one transaction. Both pass the per-user `messageSend` rate limit.
  - **Unanswered-message limit** (`UNANSWERED_MESSAGES_LIMIT` = 5, requirements "Messaging"): derived from the messages, nothing is stored. `countUnansweredMessages` reads the user's conversations whose `lastMessage.sender` is the user (at most 5: each holds at least one unanswered message) and counts their messages after the other person's newest one. A message that answers the other person is never checked. Otherwise, inside the send transaction, `lockUser` first writes to the sender's user document (`updatedAt`), so concurrent sends by the same user conflict and the retried one counts again: parallel requests can't pass the limit (`unanswered-messages.spec.ts`). Refused with 409 `UNANSWERED_MESSAGES_LIMIT`.
  - **Lists:** `GET /api/conversations` is paginated (default 10, at most 50) by latest activity (`lastMessage.createdAt`, `_id`), with an optional `pet` filter (used by the pet page); indexes `{ adopter | petOwner, lastMessage.createdAt: -1, _id: -1 }`. `GET /api/conversations/:id/messages?before=<id>` returns 30 messages, oldest first, plus `hasOlder` (index `{ conversation, _id: -1 }`).
  - **Deleting a pet** deletes its conversations, messages, notifications and reports in the same transaction (`deleteOwnedPet`).
- **Notifications** (`features/notifications/`, requirements "Notifications"): written by `conversation.service` and `application.service` through `notification.service`, inside the transaction of the change they report, so a refused or rolled-back change leaves none. No real-time delivery: the web app fetches `GET /api/notifications` (the newest 20 plus the unread count) with TanStack Query.
  - **Access:** every read and write is scoped to `recipient` from the session; `POST /api/notifications/:id/read` answers 404 `NOTIFICATION_NOT_FOUND` for anyone else's; `POST /api/notifications/read-all`. Both pass the `otherWrite` rate limit and need no confirmed email. Views carry the pet's and the actor's `{ _id, name }` only.
  - **Duplicates:** a unique partial index `{ conversation, recipient }` where `{ type: 'message', read: false }` keeps one unread message notification per conversation (further messages upsert it and move `createdAt` forward); `{ application, type }` (unique where `application` exists) notifies each application event once. Replying marks the sender's own message notification for that conversation read. Accepting also notifies the applicants whose pending applications it auto-rejects.
  - **Destinations** are chosen by the web app (`notification-target.ts`) and are existing pages that check access themselves: the conversation, `/applications`, or the pet page.
- **Ratings** (`features/ratings/`, requirements "Ratings"):
  - **Create:** `POST /api/applications/:id/rating` (`requireAuth` → `otherWrite` limit → `requireVerifiedEmail` → `validateBody`). The body is only `{ score, comment? }` (score an integer 1–5; comment trimmed, max 500, empty → none); anything else is stripped. `createRating` loads the application: neither its `applicant` nor its `petOwner` → 404 `APPLICATION_NOT_FOUND`; not `accepted` → 409 `RATING_NOT_ALLOWED`; otherwise the ratee is the other party and `raterRole` the caller's side. No transaction or `lockPet`: an accepted application never changes again, so nothing checked can change before the insert.
  - **One per party:** the unique index `{ application, rater }` is the guarantee, also for concurrent submissions; a duplicate key becomes 409 `ALREADY_RATED`. There is no update or delete route.
  - **Reads:** `GET /api/users/:id/ratings` (signed-in users, paginated newest first, default 10, at most 50) returns `{ _id, score, comment?, raterRole, rater: { _id, name }, createdAt }`: never an email or the pet. `GET /api/users/:id` adds `ratingSummary: { average, count }`, computed on every read with one `$match`/`$group` aggregation (average rounded to one decimal, `null` without ratings); nothing is stored on the user. Both use the index `{ ratee, createdAt: -1, _id: -1 }`.
  - **`ratedByMe`** on accepted applications in `/applications/mine`, `/applications/received` and the action responses: one `$in` query per page (`findRatedApplicationIds`), not one per row.
  - **Deletion:** adopted pets and accepted applications can't be deleted in the app, so a rating's application and pet always exist. The demo purge deletes the ratings of the demo applications; the manual account deletion deletes the ratings given and received ([account-deletion.md](account-deletion.md)). Rating views read the rater's name without a fallback, so nothing may reference a deleted user.
  - **No notification** is written for a rating.
- **Reports** (`features/reports/`, requirements "Reports"; the admin side is in §5b):
  - **Create:** `POST /api/users/:id/reports` and `POST /api/pets/:id/reports` (`requireAuth` → `reportSubmit` limit, 5 per 10 minutes and 20 per day → `requireVerifiedEmail` → `validateBody`). The body is only `{ reason, comment? }`: a reason from the list for that kind of target (`USER_REPORT_REASONS`, `PET_REPORT_REASONS`), the comment trimmed, max 500, empty → none, required for `other`. The reporter comes from the session and the target from the URL; forged fields are stripped.
  - **Checks:** `reportUser`: no such user → 404 `USER_NOT_FOUND`, oneself → 409 `CANNOT_REPORT_SELF`. `reportPet`: missing, or hidden for anyone but its owner and admins → 404 `PET_NOT_FOUND` (as `GET /api/pets/:id`, so reporting reveals nothing); own pet → 409 `CANNOT_REPORT_SELF`. A pet report stores the owner as `targetUser`, so both kinds are found by member.
  - **One open report per reporter and target:** partial unique indexes `{ reporter, targetUser }` (member reports) and `{ reporter, targetPet }` (listing reports) where `status: 'open'`; a duplicate key becomes 409 `ALREADY_REPORTED`, also for concurrent submissions. No transaction: it is one insert, and the index decides.
  - **No member read route:** nothing lists, changes or withdraws a report outside `/api/admin/reports`, and no notification is written.
  - **Deletion:** `deleteOwnedPet` deletes the pet's reports, open or closed (`deletePetReports`); reports about the owner as a member stay. The demo purge deletes every report filed by or about a demo account or one of its pets; the manual account deletion deletes the account's reports ([account-deletion.md](account-deletion.md)). The admin queue shows a deleted member or listing as "no longer exists" (populated as `null`), so a missing reference doesn't break it.
- **Pet profile facts** (`sex`, `breed`, `compatibility`, `aloneTime`) are optional in the API input. Pets stored before they existed lack them; `withProfileDefaults` fills `unknown`/empty in every response, so no migration is needed. **Location and handover** (`location.model.ts` in the shared library): `location` is `{ country, locality, localityKey }` and `handover` a list of `pickup`/`meet`/`delivery`, deduplicated and stored in that order. Clients send only `{ country, locality }`; the locality is normalized with `normalizeLocalityText` and validated (2–80 characters, a letter, no control characters), and `localityKey` is always derived on the server with `toLocalityKey` (lowercase, Serbian Cyrillic to Latin, Latin diacritics removed, đ → dj, apostrophes dropped, other separators → `-`; other scripts kept). Changing those rules needs a one-off script that recomputes every stored key. Country names aren't stored or translated: the web formats codes with `Intl.DisplayNames` (`lib/format-country.ts`, `sr-Latn` for Serbian). Neither field is required in the Mongoose schema, because older pets lack them; `toPetView` returns `location: null` unless all three parts are strings (a city id stored as a string by the previous, unreleased version also becomes `null`) and `handover: []` when missing, and the web leaves both out. **During the first release** both are optional in the create/update input, and an update that omits them keeps the stored values, so web bundles still open from before the release don't erase them; the second release makes them required again (progress.md).
- **Pets created before ownership** have no `owner`. They stay visible, but nobody can edit, delete or apply for them until they are removed. Only early development data can be affected; `owner` has been required since 2026-10-20, before the first deployment.
- **Statuses are server-managed** and stripped from request bodies; they change only through the state machines below.
- **Pet list index:** `{ createdAt: -1, _id: -1 }` serves the default "newest" order (and "oldest", read backwards) without an in-memory sort. Name search (a case-insensitive "contains" match) and the other filters are not indexed: a contains-regex can't use an index efficiently, and the filters have only a few values each. Name and age sorts sort the matching pets in memory; at demo scale (tens of pets) that is cheap. Revisit with an index per sort if the list grows to thousands.
- **`petOwner` is a copy of the pet's owner,** set when the application is submitted, so `GET /applications/received` can filter, sort and page one collection instead of first loading all of the owner's pet ids. Pets never change owner, so the copy can't go stale.
- **Application list indexes:** `{ applicant, createdAt: -1, _id: -1 }` and `{ petOwner, createdAt: -1, _id: -1 }` match the newest-first order of the two paginated lists.
- **Unique partial indexes on applications:**
  - `{ pet, applicant }` for statuses `pending`, `accepted` and `rejected`: one application per user and pet; a withdrawn one can be replaced.
  - `{ pet }` where `status: 'accepted'`: at most one accepted application per pet.

## 5. Adoption workflow

The state machines live in the shared library (`adoption-application.model.ts`), so the API enforces them and the web uses them to decide which buttons to show. Statuses change only through explicit actions; nothing sets a status directly.

### Application states

Diagram: [Application states](diagrams/adoption.md#application-states). For the whole journey across features: [Adoption overview](diagrams/adoption.md#adoption-overview).

### Pet states

Diagram: [Pet states](diagrams/adoption.md#pet-states).

- **How the two machines interact:** the pet status always follows from its applications. `application.service.ts` applies the pet transition in the same transaction as the application change, and `transitionPetStatus` rejects any change the pet machine doesn't allow.
- **When a transition fails:**
  - Wrong actor → 403 (`NOT_PET_OWNER` / `NOT_APPLICANT`).
  - Someone who is neither applicant nor owner → 404 `APPLICATION_NOT_FOUND`, because applications are private.
  - A final state → 409 `INVALID_STATUS_TRANSITION`.
  - An adopted pet → 409 `PET_NOT_AVAILABLE`.
- **Deleting a pet** is blocked by pending or accepted applications (409 `PET_HAS_ACTIVE_APPLICATIONS`). Otherwise its rejected and withdrawn applications are deleted with it, in one transaction.
- **Adopted pets are read-only** (`isPetEditable` in the shared lib). Every owner write to details or photos (`PUT /api/pets/:id` and the five photo routes) filters on `{ _id, owner, status: { $ne: 'adopted' } }` in the same atomic update, so a pet adopted after the form was loaded can't be changed; the photo routes also check it in `requirePetOwner`, before the upload is read. When nothing matched, the controller answers 404 `PET_NOT_FOUND`, then 403 `NOT_PET_OWNER`, then 409 `PET_ADOPTED`, in that order, so only the owner learns the reason. Status changes (`transitionPetStatus`) and admin moderation (`hiddenAt`) are separate paths and unaffected.

### Accepting an application (one transaction)

Diagram: [Accepting an application](diagrams/adoption.md#accepting-an-application) (with the notifications and the applicant-suspended check inside the transaction); submit, reject and withdraw: [the table below it](diagrams/adoption.md#reject-withdraw-and-submit).

- **Concurrency:** the first write locks the pet, so two simultaneous acceptances (or a withdraw racing a reject) can't both act on stale data. MongoDB raises a write conflict, `connection.transaction()` retries the losing transaction, and the retry sees the committed result (409). The unique "one accepted per pet" index is the final guarantee.
- **The same pattern** (lock the pet, check, write, adjust the pet status) is used for submit, reject and withdraw, so the pet status stays consistent even when the last two pending applications end at the same moment.

### Messages and notifications

Replying in a conversation (`POST /api/conversations/:id/messages`, `sendReply` in `conversation.service.ts`). Starting one from the pet page (`POST /api/pets/:petId/conversations`, `sendMessageAboutPet`) is the same, except that it locks the pet first and applies the pet rules (hidden or missing → 404, own pet → 403, adopted → 409 for a new conversation).

Diagram: [Replying in a conversation](diagrams/messaging.md#replying-in-a-conversation); notification types: [Where notifications come from](diagrams/messaging.md#where-notifications-come-from).

- **Application events** use the same mechanism: `application.service.ts` calls `notifyApplicationEvents` inside the submit, accept and reject transactions (including the automatic rejections when another application is accepted), so a rolled-back change leaves no notification.
- **What notifications are not:** no email, push or WebSocket delivery, and no per-conversation unread marker; reading a conversation without replying leaves its notification unread (requirements "Known limitations").

### 5b. Administration

Admins see platform-wide counts, users, pets, applications, members' reports and the audit log; they change roles, suspend and reinstate users, hide and restore listings, and resolve or dismiss reports. Applications stay **read-only**: adoption decisions stay with owners and applicants (§5), so admins can't create a second accepted application or skip the pet lock. The application list leaves out the applicant's message.

| Endpoint (all behind `requireAdmin` + rate limits) | Purpose |
|---|---|
| `GET /api/admin/stats` | Users (total, admins, suspended), pets by status and hidden, applications by status, open reports, the 5 newest audited *changes* |
| `GET /api/admin/audit?action=&page=&pageSize=` | The audit log, newest first (not itself audited) |
| `GET /api/admin/users?search=&role=&status=&page=&pageSize=` | Users with role, suspension, pet and application counts; search matches name or email (escaped, any case); page size 20 (max 50). **Audited** (`users.viewed`) |
| `PUT /api/admin/users/:id/role` `{ role }` | Change a role |
| `POST /api/admin/users/:id/suspend` `{ reason? }` / `…/reinstate` | Suspend / lift a suspension |
| `GET /api/admin/pets?…&visibility=&owner=` | The pet list (public parameters, hidden pets included) with owners and `hiddenAt`; `owner` (a user id, admin-only, 400 `VALIDATION_FAILED` if malformed) is an exact match on the indexed `owner` field. **Audited** (`pets.viewed`; the filter name, never the id) |
| `POST /api/admin/pets/:id/hide` `{ reason? }` / `…/restore` | Hide / restore a listing |
| `GET /api/admin/applications?status=&page=&pageSize=` | All applications with pet, applicant and owner (no message). **Audited** (`applications.viewed`) |
| `GET /api/admin/reports?status=&targetType=&page=&pageSize=` | Reports, `open` by default, newest first, with reporter, reported member, listing and deciding admin as `{ _id, name, email }` (a deleted one is `null`), the comment and the note. **Audited** (`reports.viewed`) |
| `POST /api/admin/reports/:id/resolve` `{ note? }` / `…/dismiss` | Decide an open report (final); the note is stored on the report, not in the audit log |

**Rules** (in `user-role.service.ts`, `pet-moderation.service.ts` and `report-review.service.ts`):
- Nobody changes their own role or suspends themselves.
- The last admin keeps the role.
- Admins can't be suspended; suspended users can't be made admins.
- Suspension keeps all data. A suspended applicant's pending applications stay pending: the owner can reject them, but accepting returns 409 `APPLICANT_SUSPENDED`.
- Hiding keeps the pet, its status and its applications; only new applications are refused (404, checked after the pet lock). The owner keeps seeing and managing it and can't unhide it (`hiddenAt` is in no input schema).
- Deciding a report only records the decision (`status`, `closedBy`, `closedAt`, optional `adminNote`); suspending or hiding stays a separate action. Nobody decides a report whose `targetUser` is themselves (403 `CANNOT_REVIEW_OWN_REPORT`), so an admin can't close a report about themselves or their own listing. The update matches only `status: 'open'`: of two admins deciding at once, one gets 409 `REPORT_ALREADY_CLOSED`; a report that no longer exists gives 404 `REPORT_NOT_FOUND`. The audit entry (`report.resolved` / `report.dismissed`) names the reported member and listing and stores the report's id and type in `metadata`, never the comment or the note.

Diagram: [An audited admin change](diagrams/admin.md#an-audited-admin-change) (the first admin by command, then changes from the admin area).

- **Why the guard document:** each transaction alone would see another admin, so two admins demoting each other at the same moment could otherwise leave none; likewise a promotion and a suspension of the same user could otherwise both succeed. Every role or suspension change writes the same document first; MongoDB lets one transaction hold it, the other retries and then sees the result (both tested).
- **Effect on sessions:** nothing to revoke. The next request of the affected user is authorized against the current role and suspension (tested: a demoted admin gets 403, a suspended user's open session gets 403 `ACCOUNT_SUSPENDED` and is ended).
- **Rate limits** (`core/middleware/rate-limit.ts`): per admin account, keyed by the user id from the session (spoofed `X-Forwarded-For` headers don't matter): 300 reads and 30 changes per 15 minutes, 429 `RATE_LIMITED`. Counters are in process memory, like the sign-in limits: they reset on restart and are not shared between several API instances.

**The audit chain** (`admin-audit.service.ts`):
- **Appending:** every entry gets the next `seq`, the previous entry's hash as `prevHash`, and `hash` = HMAC-SHA256 (with `AUDIT_HMAC_KEY`) or SHA-256 (without a key) over its content. The single `AUDIT_CHAIN_HEAD` document is updated in the same transaction, which serializes concurrent appends.
- **Checking:** `pnpm audit:verify` (or `verifyAuditChain`) walks the chain and reports gaps, broken links, changed content and a head that doesn't match the last entry.
- **Trust boundary: tamper-evident, not tamper-proof.** The application can't change or delete entries, but anyone with database write access can.
  - Without the key, they can also rewrite the chain consistently.
  - With the key (kept outside the database), they can't forge entries, but they can still delete the newest entries and roll back the head.
  - Detecting that needs a copy of the head outside the database (see deployment.md, "Admin audit log").

## 6. Runtime environments

Three environments, each with its own data: **local development** (MongoDB in Docker, API and web with Nx; ports 27018/3333/4200), **Docker QA** (built images, own MongoDB server and volumes; 127.0.0.1:4203/3336/27019) and **E2E** (own servers and an in-memory database per run; 4201/3334). The **hosted demo** (below) runs the same code on managed services.

### Hosted demo

The live demo (`https://pet-adoption-26o.pages.dev`) runs on managed free tiers. The settings, without real values, are in [`.env.render.example`](../.env.render.example).

Diagram: [Hosted demo](diagrams/environments.md#hosted-demo).

- **One origin.** The browser sends API requests to `/api` on the Pages site, so the `SameSite=Lax` session cookie stays first-party and the API's `Origin` check compares against the Pages origin (`CORS_ORIGIN`). Platform domains such as `pages.dev` and `onrender.com` are on the Public Suffix List, so calling the Render host directly from the browser would make the cookie cross-site (deployment.md, §11 "Same-site cookies").
- **The proxy** (`proxyApiRequest`) forwards method, path, query, headers and a streamed body to `API_ORIGIN` and returns the API's response unchanged (including `Set-Cookie`; redirects are not followed). It removes client-supplied forwarding and client-IP headers, adds the `PROXY_SECRET` and the client IP Cloudflare saw (`CF-Connecting-IP`), and fails closed (500) if its bindings are missing or malformed. Both bindings exist only in the Pages project settings.
- **The API checks the secret first** (`core/middleware/require-proxy-secret.ts`, mounted right after the request logger): with `PROXY_SECRET` set, every request without the matching `X-Proxy-Secret` gets 403 `PROXY_REQUIRED`, except `GET`/`HEAD /api/health` for Render's health check. Only with a valid secret does the forwarded client IP replace `req.ip` for the per-IP rate limits. `TRUST_PROXY=1` still decides HTTPS detection for the `Secure` cookie. Without `PROXY_SECRET` (development, QA, E2E) the check is off.
- **Photos** use `STORAGE_DRIVER=cloudinary` (§1): the API uploads re-encoded files to Cloudinary and stores only the keys; browsers load the photos from Cloudinary's CDN, not through the proxy.
- **Database:** MongoDB Atlas, which is a replica set, so transactions work as locally.

The self-hosted alternative (the same images behind Caddy on one VM, local photo storage) is prepared but not used; see [deployment.md](deployment.md).

### Docker Compose

- **`docker-compose.yml`: MongoDB only** (`mongodb`, mongo:8, replica set `rs0`, host port 27018, volume `mongodb_data`) for local development. The API and web app run with Nx on the host.
- **Built images** run only in the Docker QA stack below. The API image is built from the Nx `prune` output (bundle plus a pruned lockfile). The web image serves the Vite build with nginx, which sends every client-side route to `index.html`.
- **Plain HTTP:** QA runs the API with `NODE_ENV=development`, so session cookies are not marked `Secure`.

### Docker QA stack

`docker-compose.qa.yml` (project `pet-adoption-qa`) runs the Dockerfiles for manual QA and for showing the app. It shares nothing with the development MongoDB: different containers, network and volumes.

Diagram: [Docker QA stack](diagrams/environments.md#docker-qa-stack).

- **Isolation by storage:** a separate MongoDB server and separate volumes, not just a different database name.
  - **Fixed connection:** the API's connection string is fixed in the QA file.
  - **Host names blocked:** `host.docker.internal` and `gateway.docker.internal` resolve to the container itself.
  - **Still reachable by raw IP:** the development MongoDB's published port 27018 can still be reached at the Docker host's IP addresses. Nothing in the QA configuration uses them.
- **Bound to `127.0.0.1`:** all three ports. The API's CORS origin is `http://127.0.0.1:4203`, so the QA session cookie (on `127.0.0.1`) never collides with the other environments' cookies on `localhost`.
- **Scripts:** `pnpm qa:up|ps|logs|down` always pass the QA file and project and refuse options such as `-v`.
  - **`pnpm qa:seed`** seeds exactly `http://127.0.0.1:3336/api`.
  - **`pnpm qa:reset`** checks the containers' project, volumes and database before emptying the QA data; it never deletes volumes. See `apps/api/src/scripts/qa/qa-config.ts`. Exactly what it deletes and keeps: README, "Docker QA environment".
- **`qa:up` doesn't wait for health:** it runs `up -d --build` and returns; `pnpm qa:ps` shows when all three are `healthy`. Compose starts them in order (MongoDB, then the API, then the web), each only after the previous one is healthy.

### E2E tests

Diagram: [E2E tests](diagrams/environments.md#e2e-tests).

- **Admins in E2E** are created exactly like in production: the test registers a user through the API, then runs the real `admin:grant` command against the run's database (fixed port 27031, `E2E_MONGODB_URI` in `support/config.ts`). There is no test-only way to become an admin.

- **Isolated:** Playwright starts both servers itself (`reuseExistingServer: false`), so dev servers, Docker containers and dev data are never used.
- **Production build:** the web app is built with the same `vite build` as `nx build` and the web image, with `VITE_API_URL` set to the E2E API, into its own folder (`dist/e2e/web`, so `dist/apps/web` is never replaced). The API runs from source without `NODE_ENV=production`, because production mode needs HTTPS (secure cookie) and a proxy (`trust proxy`); it uses the production Argon2 parameters.
- **Failure artifacts:** a trace and a screenshot per failed test in `apps/web-e2e/test-results/`; in CI also an HTML report in `apps/web-e2e/playwright-report/`. The CI `e2e` job uploads both only when it fails (14 days). Open a trace with `pnpm exec playwright show-trace <trace.zip>`.
- **No seed data:** each test creates uniquely named users and pets through the API, then checks the journeys in the UI.
- **No retries:** login and register share the per-IP rate limit, and retries would add attempts against the same API process.
- **Sign-in limit:** every test registers or signs in from the same address, so the E2E API raises the per-IP limits on login and register (20 per 15 minutes), new accounts and email confirmations with `AUTH_ATTEMPTS_PER_IP` (`E2E_API_ENV` in `support/config.ts`; read by `core/config/auth-rate-limit.ts`). The API refuses to start with it set when `NODE_ENV=production`; the API tests run with the real limit.
- **Accessibility scans:** `accessibility.spec.ts` runs axe (`@axe-core/playwright`) on representative pages and states (signed out, signed in, admin; forms with errors, the account menu, a confirmation dialog) with the WCAG 2.0–2.2 A/AA rule tags, and fails on any violation. `support/accessibility.ts` holds the tags and the failure message (one entry per rule, with the elements and a help link). Automated rules cover only part of WCAG; keyboard, screen-reader and zoom checks stay manual.
- **Accessibility report:** every scan also attaches its results (and, when it found something, full-page screenshots) to the test. Whenever a run includes tests tagged `@a11y`, `support/accessibility-reporter.ts`, added beside the normal reporters, turns them into `apps/web-e2e/test-results/accessibility-report/report.md` with `images/`: a summary, violations and needs-review items per state with WCAG criteria, elements, HTML and fixes, and one screenshot per rule with its elements outlined. The outline is CSS that Playwright applies only while taking the screenshot (`screenshot({ style })`), after the scan. Elements without a visible box, or filling the whole page, are listed but not outlined. `test-results/` is gitignored, emptied by each run, restored by the Nx cache and uploaded by CI on failure.

## 7. Nx workspace and module boundaries

Four Nx projects, found from the pnpm workspace (`pnpm-workspace.yaml`); targets are mostly inferred by the plugins in `nx.json` (`@nx/js/typescript`, `@nx/vite`, `@nx/vitest`, `@nx/eslint`, `@nx/playwright`). The API's build, serve and prune targets are written out in `apps/api/package.json` (`nx` field). `pnpm nx show project <name>` lists a project's final targets; `pnpm nx graph` draws the graph.

Diagram: [Nx projects](diagrams/system.md#nx-projects).

The Nx graph has four edges. `web → models` and `api → models` come from imports. The E2E project imports neither app; it starts them by file path, so its two edges are declared by hand (`implicitDependencies` in the `nx` field of `apps/web-e2e/package.json`, 2026-12-04). Because of them, a change to the web app, the API or the shared library invalidates the cached E2E result and makes `nx affected` select E2E. The dotted arrow is a dependency Nx can't see.

### What is enforced, and by what

| Rule | Enforced by | Checked 2026-12-04 |
|---|---|---|
| No relative or absolute path into another project (`../../api/src/...`, `../../../packages/shared/models/src/...`) | `@nx/enforce-module-boundaries` (root `eslint.config.mjs`), run by every project's `lint` target, which CI runs | Probed with ESLint on virtual files: both fail with "Projects cannot be imported by a relative or absolute path" |
| Only the shared library's entry point (`@pet-adoption/models`), never `@pet-adoption/models/src/...` | The `exports` field in `packages/shared/models/package.json`, which Node, TypeScript (`moduleResolution` bundler/nodenext) and Vite follow; **not** the lint rule | Node's resolver: `ERR_PACKAGE_PATH_NOT_EXPORTED`; ESLint reports nothing |
| A project imports only the workspace packages it declares (`workspace:*`), so `web` can't import `@pet-adoption/api` | pnpm links only declared workspace packages into each project's `node_modules`; **not** the lint rule | Node's resolver: `MODULE_NOT_FOUND`; ESLint reports nothing |
| No circular dependencies between projects | The boundary rule | Nothing to find: the graph has no cycle |
| Constraints by tag (e.g. "shared may not depend on api") | **Nothing.** `depConstraints` is `{ sourceTag: '*', onlyDependOnLibsWithTags: ['*'] }`, and `web` and `web-e2e` have no tags | Config read |
| The shared library stays free of runtime and framework dependencies | Convention. Its `package.json` declares none, but every package in the root `node_modules` is still resolvable from it | Not enforced |
| The web app doesn't import server-only packages (`mongoose`, `express`, ...) | Convention, for the same reason | Not enforced |
| Inside an app: features don't reach into each other's internals; API `core/` imports no feature; `features/<area>/{api,components,hooks,pages,utils}` | Convention (CLAUDE.md, §2c). The boundary rule works between projects, not between folders | A `features/pets` → `features/admin/api` import passes lint |

### Known gaps

- **E2E caching (fixed 2026-12-04).** The `e2e` target's inputs are the `web-e2e` files plus its dependencies' production files. Until the implicit dependencies were added, it had no dependencies, so a change only in `apps/web` or `apps/api` could replay an earlier result. Now production changes in either app (or the shared library) invalidate it; changes to their `*.spec.ts` files don't, which is intended. `--skip-nx-cache` is only needed to force a rerun. `nx affected` works per project, so even a spec-only change in an app selects E2E, and the cache then decides whether Playwright reruns. CI isn't affected either way: it uses `run-many` and starts with an empty cache.
- **Tags don't constrain anything.** With one shared library the rules that matter are covered by `exports` and pnpm, as shown above.
- **Generated leftovers:** `docker:build` on the API is an `nx:noop` (the images are built by the Dockerfiles, which run `nx run @pet-adoption/api:prune` and `nx build @pet-adoption/web`), `nx-release-publish` on the API is unused, `@nx/react/router-plugin` in `nx.json` adds nothing (the web app is a Vite SPA, not React Router framework mode), and `customConditions: ["@pet-adoption"]` in `tsconfig.base.json` matches no condition in the library's `exports`. All are harmless.
- **`functions/`** is outside every Nx project: it isn't linted or type-checked by Nx. Its logic lives in `apps/web/src/edge/api-proxy.ts`, which the web project lints and tests.
