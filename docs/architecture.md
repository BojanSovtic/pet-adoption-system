# Architecture

Diagrams of the **current** implementation (reviewed against the code on 2026-11-16; §1, §2a, §2b, §5 "Messages and notifications", §6 "Docker QA stack" and §7 re-checked on 2026-12-04). For user-facing rules, see [requirements.md](requirements.md); for status and open issues, see [progress.md](progress.md); for the hosted demo, see §6 "Hosted demo"; for the self-hosted alternative, see [deployment.md](deployment.md); for conventions, see [../CLAUDE.md](../CLAUDE.md).

Legend: every diagram shows implemented behavior. Dashed arrows in §1 and §7 are build-time imports; in §2b they are error paths.

Reading order for a newcomer: §1 (what runs where), §7 (how the Nx workspace is split), §2a and §2b (one request from the page to the database), §3 (sessions and roles), §5 (the adoption and messaging workflows), §6 (the environments).

## 1. System architecture

The diagram shows local development. The hosted demo uses the same apps with a proxy in front of the API, a hosted database and Cloudinary for photos (§6, "Hosted demo").

```mermaid
flowchart LR
  subgraph nx["Nx workspace (pnpm)"]
    direction TB
    web["apps/web<br/>React 19 + Vite<br/>localhost:4200"]
    api["apps/api<br/>Express 4 (esbuild bundle)<br/>localhost:3333"]
    models["packages/shared/models<br/>@pet-adoption/models<br/>types + constants only"]
  end

  browser(["Browser"])
  operator(["Operator with server access"])
  cli["pnpm admin:grant / admin:revoke / users:verify / audit:verify<br/>apps/api/src/scripts/"]
  mongo[("MongoDB 8, single-node replica set<br/>Docker container (host port 27018)<br/>pets, users, sessions,<br/>adoptionapplications,<br/>conversations, messages,<br/>notifications, emailverificationtokens,<br/>adminaudits, auditchainheads,<br/>rolechangeguards")]

  browser -- "loads SPA" --> web
  browser -- "axios /api/*<br/>JSON + sid cookie<br/>(withCredentials, CORS)" --> api
  web -. "imports types<br/>(workspace:*)" .-> models
  api -. "imports types + constants<br/>(bundled inline)" .-> models
  api -- "Mongoose 9<br/>(pets, users, applications,<br/>conversations, admin audit;<br/>transactions)" --> mongo
  api -- "connect-mongo<br/>(sessions, same client)" --> mongo
  operator -- "runs" --> cli
  cli -- "changeUserRole / verifyAuditChain<br/>(only MONGODB_URI + optional<br/>AUDIT_HMAC_KEY)" --> mongo
  uploads[("Uploaded pet photos (re-encoded)<br/>STORAGE_DRIVER=local: disk (UPLOADS_DIR)<br/>dev: apps/api/uploads<br/>Docker QA: pet-adoption-qa_uploads_data<br/>(FileStorage interface)")]
  api -- "save / delete files" --> uploads
  browser -- "img src: /uploads/pets/…" --> api
```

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

```mermaid
flowchart LR
  router["app/router.tsx<br/>URL → page component<br/>(no loaders or actions)"]
  page["features/*/pages + components<br/>rendering, local state,<br/>forms (useFormValidation + zod)"]
  tq["TanStack Query<br/>useQuery / useMutation<br/>cache keyed by the query-key factories"]
  qc["app/query-client.ts<br/>retry only network/5xx,<br/>global error toast,<br/>UNAUTHENTICATED → signed out"]
  fn["features/*/api<br/>one async function per endpoint<br/>+ the feature's query-key factory"]
  http["lib/api-client.ts (axios)<br/>baseURL = VITE_API_URL, cookie sent,<br/>every failure → ApiError"]
  api(["Express API /api/*"])
  models["@pet-adoption/models<br/>types, limits, state machines"]

  router --> page --> tq --> fn --> http --> api
  qc -. "policy for every<br/>query and mutation" .-> tq
  page -. "which actions to show<br/>(state machines, isPetEditable)" .-> models
  fn -. "request and response types" .-> models
```

- **Pages and components** call `useQuery` / `useMutation` directly with the feature's API functions; `hooks/` holds only queries several components share (`useCurrentUser`, `usePendingApplicationCount`, ...). Components never import axios; they import `ApiError` only to check error codes.
- **The current user** is the query `['auth', 'me']`. Every identity change (sign-in, sign-out, a 401, suspension) goes through `setCurrentUser` (`features/auth/utils/set-current-user.ts`), which also removes every per-user cache.

**Example: saving the pet edit form** (`PUT /api/pets/:id`, `features/pets/pages/pet-form-page.tsx`).

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Page as PetFormPage<br/>(/pets/:id/edit)
  participant V as useFormValidation<br/>(petFormSchema)
  participant M as useMutation
  participant Fn as features/pets/api<br/>(updatePet, photo calls)
  participant API as Express API

  User->>Page: submit
  Page->>V: validateForSubmit()
  alt invalid
    V-->>User: every invalid field shows its error, the first is focused, no request
  else valid
    Page->>M: mutate({ input: full pet, images: photo changes })
    M->>Fn: updatePet(id, input)
    Fn->>API: PUT /api/pets/:id (JSON + sid cookie)
    alt saved
      M->>Fn: then the photo steps: delete removed, upload new, set main
      M->>M: invalidate ['pets'] (every list and detail)
      M-->>User: success toast (or a photo-failure toast), then navigate to /pets/:id
    else 4xx / 5xx { code, details? }
      Fn-->>M: throws ApiError { status, code, details }
      M-->>Page: mutation.error (meta.skipGlobalErrorToast: no global toast)
      Page-->>User: inline message (getErrorMessage) + server field errors on the fields
    end
  end
```

- **React Router only picks the page component.** There are no route loaders or actions; data is fetched inside components with TanStack Query.
  - **Keys:** `petQueryKeys.list(query)` = `['pets', 'list', { search, species, status, location, sex, goodWith, ageMin, ageMax, aloneTime, sort, page, pageSize }]`, `petQueryKeys.detail(id)`, `applicationQueryKeys.mine(query)` / `.received(query)` = `['applications', 'mine' | 'received', { page, … }]`, `conversationQueryKeys` (`['conversations', 'list' | 'detail' | 'messages', …]`), `userQueryKeys` (`['users', 'profile' | 'pets' | 'ratings', id, …]`), `notificationQueryKeys.all` (`['notifications']`, list and unread count in one response; 30 s stale time, refetched on focus, navigation and opening the panel) and `['auth', 'me']`. Application, conversation, notification, profile, "My pets" and admin data are removed on every identity change (`setCurrentUser`). Invalidating `['pets']` refreshes every list and detail.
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

```mermaid
flowchart TB
  req(["HTTP request"]) --> reqlog["requestLogger<br/>new random request id → X-Request-Id header,<br/>request context for the logger;<br/>one JSON log line when the response ends"]
  reqlog --> proxy["requireProxySecret<br/>(only with PROXY_SECRET: the hosted demo, §6)<br/>no matching X-Proxy-Secret → 403 PROXY_REQUIRED"]
  proxy -- "/uploads/*<br/>(local storage only)" --> files["helmet (CORP cross-origin)<br/>static photo files<br/>(nosniff, immutable cache)"]
  proxy --> headers["helmet<br/>CSP default-src 'none', DENY framing,<br/>nosniff, CORP same-origin; no X-Powered-By"]
  headers --> cors["cors<br/>origin = CORS_ORIGIN, credentials"]
  cors --> origin["requireTrustedOrigin<br/>unsafe method + foreign Origin → 403"]
  origin --> ipwrite["writeIpRateLimit (/api, not GET, not /api/auth)<br/>500 per 10 min per IP → 429 RATE_LIMITED"]
  ipwrite --> json["express.json (100 kB)<br/>bad JSON → 400 INVALID_JSON<br/>too large → 413 PAYLOAD_TOO_LARGE<br/>bad encoding/charset → 415"]
  json --> session["sessionMiddleware<br/>loads req.session from the sid cookie"]
  session --> router{"router"}

  router -- "/api/health" --> health["{ status: 'ok' }"]
  router -- "/api/ready" --> ready["MongoDB ping<br/>→ { status: 'ok' } or 503 DATABASE_UNAVAILABLE"]
  router -- "/api/auth/*" --> rate["rate limiters<br/>(login, register, email verification)"]
  router -- "GET /api/pets/mine<br/>POST/PUT/DELETE /api/pets/*<br/>all /api/applications/*<br/>POST /api/pets/:id/applications<br/>all /api/conversations/*<br/>POST /api/pets/:id/conversations<br/>all /api/notifications/*<br/>GET /api/users/:id[/pets]" --> auth["requireAuth<br/>reads the user (role, suspension) now<br/>missing → 401 UNAUTHENTICATED<br/>suspended → session ended,<br/>403 ACCOUNT_SUSPENDED"]
  auth -- "changes" --> userrate["per-user write limits (user id from the session)<br/>applications / new pets / photo uploads / messages / other changes<br/>burst + daily window → 429 RATE_LIMITED"]
  router -- "/api/admin/* (every path,<br/>router-level)" --> admin["requireAdmin<br/>requireAuth, then role = admin<br/>→ 401 / 403 ADMIN_REQUIRED<br/>+ per-admin rate limits<br/>→ 429 RATE_LIMITED"]
  router -- "GET /api/pets, /api/pets/:id (public)<br/>/api/auth/me, /logout" --> controller
  router -- "any other /api path" --> notfound["404 ROUTE_NOT_FOUND"]

  rate --> validate["validateBody(zod)<br/>(POST/PUT with a body only)<br/>→ 400 VALIDATION_FAILED"]
  auth -- "reads" --> validate
  userrate --> validate
  userrate -- "new pet, apply,<br/>start conversation, reply" --> verified["requireVerifiedEmail<br/>unconfirmed → 403 EMAIL_NOT_VERIFIED"]
  verified --> validate
  admin --> validate
  validate --> controller["asyncHandler(controller)<br/>checks ids, throws AppError<br/>no owned pet matched → 403 / 404"]
  controller --> service["service<br/>pet.service (owner-scoped queries)<br/>application.service (transactions)<br/>conversation.service (participant-scoped)<br/>auth.service / user.service<br/>admin.service / user-role.service<br/>pet-moderation / admin-audit.service"]
  service --> model["Mongoose model<br/>PetModel / UserModel / ApplicationModel<br/>ConversationModel / MessageModel<br/>AdminAuditModel / AuditChainHeadModel<br/>RoleChangeGuardModel"]
  model --> db[("MongoDB")]
  controller --> ok(["JSON response / 201 / 204"])

  proxy & cors & origin & ipwrite & json & rate & auth & userrate & verified & admin & validate & controller & notfound -. "next(error)" .-> handler["errorHandler<br/>→ { code, details? }<br/>logs only 500s (with stack and request id)"]
```

- **Logging and request ids.** `requestLogger` runs first. It gives every request a server-generated UUID (returned as `X-Request-Id`; a client-sent one is ignored) and runs the rest of the request in an `AsyncLocalStorage` context, so any log line written while handling it (error handler, storage, audit, readiness) carries the same `requestId`. The logger (`core/logging/logger.ts`) writes one JSON object per line to stdout, with explicitly chosen fields only.

- **Controllers stay thin.** They read params and session, call a service, and map "not found" to `NotFoundError`. Services hold the database access.
- **Errors leave through one place.** Every error, including rate-limit, validation and origin errors, reaches `errorHandler`. Response bodies are always `{ code, details? }`; the web translates `code`.
- **Not every route has every step.**
  - Body validation runs only on routes with a JSON body (`POST /pets`, `PUT /pets/:id`, `POST /pets/:petId/applications`, `POST /pets/:petId/conversations`, `POST /conversations/:id/messages`, `POST /auth/register`, `POST /auth/login`, `POST /auth/email-verification/confirm`, `PUT /admin/users/:id/role`).
  - `requireAuth` runs on pet create, update, delete and photo routes, on every application and conversation route and on the profile routes, *before* validation, so anonymous requests get 401 whatever the body.
  - `requireAdmin` is mounted on the whole `/api/admin` router (`router.use`), so it also runs for admin paths that match no route: access is denied by default. The admin rate limits run right after it (§5b).
  - Rate limiting runs on `register`/`login` (per IP and per IP+email; new accounts also per IP and day), on confirming an email address (per IP), on every admin request (per admin account), on every other change after `requireAuth` (per user, six kinds with a burst and a daily window), and on all changes outside `/api/auth` per IP before the body is read. Values: `USER_WRITE_LIMITS` / `WRITES_PER_IP` in `core/middleware/rate-limit.ts`.
  - Photo uploads (`POST /pets/:id/images`, `PUT /pets/:id/image`) check the upload rate limit, then ownership (and free slots), before `multer` reads the multipart body. At most 2 images are processed at once per API process. The controller then runs `processPetImage` (magic bytes → `sharp` header check, ≤ 40 MP → re-encode without metadata, EXIF rotation applied, ≤ 2000 px) before anything is stored; the uploaded bytes are never saved.
- **Ownership is enforced in the query itself:** `findOneAndUpdate` / `findOneAndDelete` with `{ _id, owner: userId }`. When nothing matches, a second `exists` check decides between 403 `NOT_PET_OWNER` and 404 `PET_NOT_FOUND`. Pets are public, so this reveals nothing private.
- **`GET /api/pets` is paginated.** The query string is validated by `petListQuerySchema` (through `parseInput`), giving the same `VALIDATION_FAILED` errors as bodies.
  - **Parameters:** a name search (case-insensitive and escaped); `species`, `status`, `location` (one city id, exact match) and `sex` (`male`/`female`) filters; `goodWith` (one comma-separated parameter of `children`, `dogs`, `cats`; every listed target must be `yes`); `ageMin`/`ageMax` (inclusive, 0–100; an inverted range just matches nothing); `aloneTime` (`short`/`part-day`/`full-day`, meaning at least that long); a whitelisted `sort` (`newest` (default), `oldest`, `name`, `name-desc`, `age`, `age-desc`); `page` (at most 10,000) and `pageSize` (default 12, at most 50). Like the others, a repeated `goodWith` is rejected.
  - **How the query runs:** `toPetListFilter` (`pet.service.ts`) builds one filter (AND between parameters) that applies before `skip`/`limit`, and `countDocuments` uses the same filter. Name and age sorts break ties by newest listing, then `_id`. The admin pet list shares the schema and service, so it accepts the same parameters.
  - **Response:** `{ items, page, pageSize, totalItems, totalPages }`.
- **`GET /api/pets/mine`** (signed in) returns the session user's pets, every status and hidden ones included, paged like the profile list (`myPetsQuerySchema`: `search`, `status`, `sort` from `MY_PETS_SORT_OPTIONS` = newest/oldest/name/name-desc, default newest, `page`, `pageSize`; any other parameter, such as `owner` or the public list's filters, is ignored). Search and status reuse the public list's filter builder; the owner is set after it, from the session. It shares `listPetsByOwner` with `GET /api/users/:id/pets` (scope `all` vs. `listed`). The route is registered before `/:id`. Web: `petQueryKeys.minePage(query)` = `['pets', 'list', 'mine', query]`, under `lists()` so the delete button's list update covers it; removed on identity changes.
- **The application lists are paginated the same way** (`page`, `pageSize` default 10, at most 50; newest first with `_id` as tie-breaker). `/applications/mine` is scoped to the session user as applicant; `/applications/received` to the session user as `petOwner`. `/mine` also takes `pet=<id>`, which the pet page uses to fetch only that pet's newest application. `/received` also takes `status=<status>`: the owner's pending count is `totalItems` of `?status=pending&pageSize=1` (query key `applicationQueryKeys.pendingCount`, refreshed by invalidating `applicationQueryKeys.all` after every action), so no counter is stored. `POST /applications/:id/reject` takes `{ reason }`, written in the same conditional `pending → rejected` update; `accept` and `withdraw` take no body.

### 2c. API code organisation

```text
apps/api/src/
  main.ts  app.ts  listen.ts   process start, middleware order and router mounting, listening
  features/                    one folder per API area; each router is mounted in app.ts
    admin/                     /api/admin: stats, users, listings, applications, audit log
    applications/              adoption applications (state machine use, transactions)
    auth/                      password sign-in, sessions, requireAuth / requireAdmin, Argon2
    conversations/             conversations and messages
    notifications/             in-app notifications (written by the other features' services)
    pets/                      listings and photos (pet-image.ts: upload processing; pet-view.ts: response shape)
    ratings/                   ratings after accepted applications, profile summaries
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

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (LoginPage)
  participant RL as Rate limiters
  participant C as auth.controller
  participant S as auth.service + user.service
  participant SS as session.ts + connect-mongo
  participant DB as MongoDB

  B->>RL: POST /api/auth/login { email, password }
  RL->>RL: per IP: 20 per 15 min (login + register)<br/>per IP+email: 5 failed logins per 15 min
  alt limit exceeded
    RL-->>B: 429 RATE_LIMITED + Retry-After
  else allowed
    RL->>C: validateBody(loginSchema), email trimmed + lowercased
    C->>S: authenticateWithPassword
    S->>DB: users.findOne({ email }).select('+passwordHash')
    S->>S: argon2.verify (dummy hash if no user, so timing is similar)
    alt wrong email or password
      S-->>B: 401 INVALID_CREDENTIALS (no cookie)
    else valid
      C->>SS: startUserSession(req, userId)
      SS->>DB: regenerate: delete old session, insert new { userId }
      SS-->>B: 200 public User + Set-Cookie sid (HttpOnly, SameSite=Lax, Secure in prod, 7 days)
      B->>B: setQueryData(['auth','me'], user), navigate /pets
    end
  end
```

Registration (`POST /api/auth/register`) follows the same path with only the per-IP limiters (attempts per 15 minutes, new accounts per day). It runs `registerWithPassword`, which hashes with Argon2id and calls `createUser`. A duplicate email is caught by the unique index and returns 409 `EMAIL_ALREADY_REGISTERED`. On success it calls the same `startUserSession`, so registering signs the user in, and then sends the verification email. A failure there is logged and doesn't fail the registration.

**Email verification** (`features/auth/email-verification.service.ts`).

- **Token:** 32 random bytes (base64url), valid for 24 hours. Only its SHA-256 hash is stored. The email links to `<CORS_ORIGIN>/verify-email#token=…`: the fragment is never sent to a server. The email is in English and Serbian and contains nothing the user typed.
- **Issuing** (registration and `POST /api/auth/email-verification/resend`, signed in): one transaction locks the user (`lockUnverifiedUser`), deletes the old token and stores the new one; the email goes out after the commit. Concurrent requests run one after another, and the last token is the only valid one; the unique index on `user` backs this up. Resend answers 204, 409 `EMAIL_ALREADY_VERIFIED` (nothing is sent) or 503 `EMAIL_DELIVERY_FAILED` (the user can retry; the previous link no longer works).
- **Confirming** (`POST /api/auth/email-verification/confirm` with `{ token }`, no session needed and none started): one transaction deletes the token if it hasn't expired and sets `emailVerifiedAt` only if it is `null`. The deletion makes it single-use: of simultaneous requests one succeeds (204), the others get 400 `VERIFICATION_TOKEN_INVALID`, like unknown and malformed tokens. An expired token gets 400 `VERIFICATION_TOKEN_EXPIRED` until the TTL index removes it.
- **Web:** `/verify-email` (`features/auth/pages/verify-email-page.tsx`) reads the token from the fragment, keeps it only in component state and removes it from the address bar. It sends it only when the user clicks, so a mail scanner that runs scripts can't confirm an address. `EmailVerificationNotice` (app shell) and `FormApiError` (pet, application and message forms) offer `ResendVerificationEmail`. `EMAIL_NOT_VERIFIED` and `EMAIL_ALREADY_VERIFIED` make `query-client.ts` refetch the current user.
- **Operator command:** `pnpm users:verify <email> [--yes]` (`scripts/admin/verify-user.ts`, `features/admin/user-email.service.ts`) confirms one existing account that can't receive the email. A dry run without `--yes` writes nothing. With it, the confirmation, the removal of any outstanding token and an audit entry (`user.email.verified`, source `cli`) are one transaction. No HTTP route does this.
- **Demo data:** the seeds register through the API, then have the accounts confirmed before creating anything (`scripts/demo/seed-verification.ts`). `dev:seed` (only for the `pet-adoption` database on this computer) and `qa:seed` run the operator command themselves and check the result through `/auth/me`; `prod:seed` stops and lists the commands for the operator.
- **Restrictions:** `requireVerifiedEmail` (`features/auth/require-auth.ts`) answers 403 `EMAIL_NOT_VERIFIED` on exactly four routes: `POST /pets`, `POST /pets/:petId/applications`, `POST /pets/:petId/conversations` and `POST /conversations/:id/messages`. It runs after `requireAuth` (whose one database read already has the state, so confirming applies to the next request) and after the rate limit, before validation. Admins are not exempt. `require-verified-email.spec.ts` lists every write route as restricted or open, so a new one has to be classified.
- **Logs** contain the user id, the receipt id and the kind of failure only.

### 3b. Who am I? / logout

```mermaid
sequenceDiagram
  autonumber
  participant UI as Web (useCurrentUser / UserMenu)
  participant MW as sessionMiddleware
  participant C as auth.controller
  participant DB as MongoDB

  UI->>MW: GET /api/auth/me (cookie sid)
  MW->>DB: sessions.findOne(sid)
  MW->>C: req.session.userId (or none)
  alt no session
    C-->>UI: 401 UNAUTHENTICATED → getCurrentUser returns null
  else session found
    C->>DB: users.findById(userId)
    alt user deleted or suspended
      C->>DB: endUserSession: delete session document
      C-->>UI: 401 UNAUTHENTICATED (cookie cleared)
    else user exists
      C-->>UI: 200 public User incl. role (toPublicUser: no passwordHash, missing role → user)
    end
  end

  UI->>C: POST /api/auth/logout
  C->>DB: endUserSession: delete session document
  C-->>UI: 204 + cleared sid cookie
  UI->>UI: setCurrentUser(null): remove per-user caches, ['auth','me'] = null
```

- **Session fixation:** `startUserSession` always regenerates the session id. Tests confirm the pre-login cookie stops working.
- **CSRF:** `SameSite=Lax` plus `requireTrustedOrigin`, with no CSRF tokens. Requests without an `Origin` header (non-browser clients) are allowed.
- **Authentication vs authorization.**
  - `requireAuth` (`features/auth/require-auth.ts`) only answers "who is signed in?". It also rejects sessions whose user was deleted or suspended (§3c).
  - Ownership ("may this user change this pet?") lives in the pet service queries.
  - The admin role is checked by `requireAdmin` (§3c). Browsing pets stays public.
- **Separate from the sign-in method:** `startUserSession` and `endUserSession` take only a user id. A future OAuth/OIDC callback would find or create a user and call the same function.

### 3c. Roles and authorization

```mermaid
flowchart LR
  visitor(["Visitor<br/>(signed out)"])
  user(["user<br/>(default for every account)"])
  admin(["admin"])

  subgraph public["Public"]
    browse["browse and view pets"]
  end
  subgraph signedIn["Signed in (requireAuth)"]
    post["post pets → becomes their owner"]
    apply["apply / withdraw (as applicant)"]
  end
  subgraph perPet["Per pet, not a role (owner-scoped queries)"]
    manage["edit / delete / photos of own pets"]
    decide["accept / reject applications for own pets"]
  end
  subgraph adminArea["/api/admin/* (requireAdmin)"]
    stats["stats + audit log"]
    users["list users, change roles,<br/>suspend / reinstate<br/>(not oneself, not admins,<br/>never the last admin)"]
    oversight["all pets: hide / restore listings<br/>all applications: read-only"]
  end

  visitor --> public
  user --> public & signedIn
  signedIn -. "owner of that pet" .-> perPet
  admin --> public & signedIn & adminArea
  admin -. "only for pets they own,<br/>like any user" .-> perPet
```

- **Two roles:** `user` and `admin` (`USER_ROLES` in the shared library). There is no "shelter" role: anyone signed in can post pets, and owning a pet is a relation to that pet (`pet.owner`), not a role. Admins get no shortcut around ownership or the adoption state machine; on someone else's pet they get the same 403/404 as any user.
- **Where the role comes from:** the `role` field on the user document (default `user`; missing on older users, which counts as `user`). The session stores only `userId`. `requireAuth` reads the user's `role`, `suspendedAt` and `emailVerifiedAt` from MongoDB on **every** request (one query; `requireAdmin` reuses it), so promotion, demotion and suspension take effect on the user's next request without signing in again, and nothing the client sends (body, URL, headers, the cached `/auth/me`) can grant access.
- **Suspended accounts:** `requireAuth` ends the session and answers 403 `ACCOUNT_SUSPENDED`; `/auth/me` ends it and answers 401 (the web shows the user as signed out); sign-in answers 403 `ACCOUNT_SUSPENDED` only after a correct password. Browsing stays public. Admins can't be suspended, so an active admin always remains.
- **Who can change a role or suspension:** only `changeUserRole`, `suspendUser` and `reinstateUser` (`features/admin/user-role.service.ts`), called by the admin endpoints (acting admin from the session) and, for roles, by the `admin:grant` / `admin:revoke` command (no actor; an operator with database access). Registration ignores any `role` field: `registerSchema` strips unknown keys and `createUser` writes only email, name and password hash.
- **The web** shows the Admin link and the `/admin` pages only when `/auth/me` says `role: 'admin'` (usability only). An `ADMIN_REQUIRED` response refetches `/auth/me`, so a demoted admin's UI updates; `ACCOUNT_SUSPENDED` signs the user out in the web; all admin query data is removed on every identity change (`setCurrentUser`).

## 4. Data model

### Implemented

```mermaid
erDiagram
  USER {
    ObjectId _id PK
    string email UK "trimmed, lowercase, max 254"
    string name "max 100"
    string passwordHash "Argon2id, select false, optional"
    string role "user | admin, default user, indexed; missing = user"
    date suspendedAt "null = active; set by an admin"
    date emailVerifiedAt "null = unconfirmed (new users); missing = confirmed (older users); no default"
    date createdAt
    date updatedAt
  }
  EMAIL_VERIFICATION_TOKEN {
    ObjectId _id PK
    ObjectId user UK "ref User; unique, so at most one token per user"
    string tokenHash UK "SHA-256 hex; the token itself is never stored"
    date expiresAt "24 hours after creation; TTL index removes it 7 days later"
    date createdAt
  }
  ADMIN_AUDIT {
    ObjectId _id PK
    number seq UK "1, 2, 3, ... chain position"
    string action "user.role.changed | user.suspended | user.reinstated | user.email.verified | pet.hidden | pet.restored | users.viewed | pets.viewed | applications.viewed"
    string outcome "succeeded | denied"
    ObjectId actor FK "ref User, the acting admin; absent for the CLI"
    ObjectId targetUser FK "ref User, optional"
    ObjectId targetPet FK "ref Pet, optional"
    object metadata "from/to role, reason, error code, page, filters used, row count"
    string source "admin-ui | cli"
    date createdAt
    string prevHash "hash of entry seq-1 (genesis: 64 zeros)"
    string hash "HMAC-SHA256 with AUDIT_HMAC_KEY, else SHA-256"
    boolean keyed
  }
  AUDIT_CHAIN_HEAD {
    string _id PK "'admin-audit' (single document)"
    number seq "last entry"
    string hash "last entry's hash"
  }
  ROLE_CHANGE_GUARD {
    string _id PK "'user-roles' (single document)"
    date changedAt "written first by every role change"
  }
  PET {
    ObjectId _id PK
    ObjectId owner FK "ref User, required, indexed, set from the session"
    string name "max 100"
    string species "dog | cat | rabbit | bird | rodent | other"
    number age "integer >= 0"
    string description "max 2000"
    string location "city id from PET_LOCATIONS, e.g. novi-sad; required in the input, missing on older pets"
    string status "available | pending | adopted, default available"
    string sex "male | female | unknown, default unknown"
    string breed "optional, max 60, default empty"
    object compatibility "children, dogs, cats: yes | no | unknown, default unknown"
    string aloneTime "short | part-day | full-day | unknown, default unknown"
    date hiddenAt "null = public; set by an admin (moderation)"
    array images "0-5 x { _id, key }, e.g. key pets/uuid.jpg; the first is the main photo"
    date createdAt
    date updatedAt
  }
  SESSION {
    string _id PK "session id (signed in the sid cookie)"
    date expires "TTL index removes expired sessions"
    string session "serialized cookie data + userId"
  }
  ADOPTION_APPLICATION {
    ObjectId _id PK
    ObjectId pet FK "ref Pet"
    ObjectId petOwner FK "ref User, copy of pet.owner (for owner lists)"
    ObjectId applicant FK "ref User, set from the session"
    string message "1-2000 chars"
    string status "pending | accepted | rejected | withdrawn"
    string rejectionReason "optional, 1-1000 chars, set only by the owner's reject"
    date createdAt
    date updatedAt
  }
  CONVERSATION {
    ObjectId _id PK
    ObjectId pet FK "ref Pet"
    ObjectId petOwner FK "ref User, copy of pet.owner"
    ObjectId adopter FK "ref User, who started it (from the session)"
    object lastMessage "body (preview, max 200), sender, createdAt"
    date createdAt
    date updatedAt
  }
  MESSAGE {
    ObjectId _id PK "also the paging cursor"
    ObjectId conversation FK "ref Conversation"
    ObjectId sender FK "ref User, from the session"
    string body "1-2000 chars, trimmed"
    date createdAt "no updatedAt: messages never change"
  }
  RATING {
    ObjectId _id PK
    ObjectId application FK "ref AdoptionApplication, an accepted one"
    ObjectId pet FK "ref Pet, copy of application.pet (cleanup only, never sent)"
    ObjectId rater FK "ref User, from the session"
    ObjectId ratee FK "ref User, the application's other party"
    string raterRole "owner | adopter"
    number score "integer 1-5"
    string comment "optional, max 500, trimmed"
    date createdAt "no updatedAt: ratings never change"
  }
  NOTIFICATION {
    ObjectId _id PK
    ObjectId recipient FK "ref User"
    string type "message | applicationReceived | applicationAccepted | applicationRejected"
    ObjectId pet FK "ref Pet"
    ObjectId actor FK "ref User, who caused it"
    ObjectId conversation FK "optional, for message"
    ObjectId application FK "optional, for the application types"
    boolean read
    date createdAt "moved forward when a message notification is reused"
  }
  USER ||--o| EMAIL_VERIFICATION_TOKEN : "confirms with (user)"
  USER ||--o{ PET : "owns (owner)"
  USER ||--o{ ADOPTION_APPLICATION : "submits (applicant)"
  USER ||--o{ ADOPTION_APPLICATION : "receives (petOwner)"
  PET ||--o{ ADOPTION_APPLICATION : "receives"
  PET ||--o{ CONVERSATION : "is discussed in"
  USER ||--o{ CONVERSATION : "starts (adopter) / receives (petOwner)"
  CONVERSATION ||--o{ MESSAGE : "contains"
  USER ||--o{ MESSAGE : "sends (sender)"
  USER ||--o{ NOTIFICATION : "receives (recipient)"
  PET ||--o{ NOTIFICATION : "is about"
  ADOPTION_APPLICATION ||--o{ RATING : "is rated in (at most one per party)"
  USER ||--o{ RATING : "rates (rater) / is rated (ratee)"
  SESSION }o--|| USER : "userId (plain string, not a Mongoose ref)"
  USER ||--o{ ADMIN_AUDIT : "acts (actor)"
  USER ||--o{ ADMIN_AUDIT : "is affected (targetUser)"
  PET ||--o{ ADMIN_AUDIT : "is moderated (targetPet)"
```

- **Mongoose models:** `USER`, `PET`, `ADOPTION_APPLICATION`, `CONVERSATION`, `MESSAGE`, `NOTIFICATION`, `RATING`, `ADMIN_AUDIT`, `AUDIT_CHAIN_HEAD` and `ROLE_CHANGE_GUARD` (`features/users/`, `features/pets/`, `features/applications/`, `features/conversations/`, `features/notifications/`, `features/ratings/`, `features/admin/`). `SESSION` is the `sessions` collection, managed by `connect-mongo`; it has no Mongoose model.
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
  - **Deleting a pet** deletes its conversations, messages and notifications in the same transaction (`deleteOwnedPet`).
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
- **Pet profile facts** (`sex`, `breed`, `compatibility`, `aloneTime`) are optional in the API input. Pets stored before they existed lack them; `withProfileDefaults` fills `unknown`/empty in every response, so no migration is needed. `location` is required in the create/update input but not in the Mongoose schema, because older pets lack it; `toPetView` returns those as `location: null` and the web leaves it out. City ids are ASCII (`PET_LOCATIONS` in the shared library); their names are translations (`pets:locations.*`).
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

```mermaid
stateDiagram-v2
  [*] --> pending : submit (signed-in user, not the owner)
  pending --> accepted : accept (pet owner)
  pending --> rejected : reject (pet owner)
  pending --> rejected : autoReject (system, another application accepted)
  pending --> withdrawn : withdraw (applicant)
  accepted --> [*]
  rejected --> [*]
  withdrawn --> [*]
```

### Pet states

```mermaid
stateDiagram-v2
  [*] --> available : pet created
  available --> pending : first pending application
  pending --> available : last pending application rejected or withdrawn
  pending --> adopted : an application is accepted
  adopted --> [*]
```

- **How the two machines interact:** the pet status always follows from its applications. `application.service.ts` applies the pet transition in the same transaction as the application change, and `transitionPetStatus` rejects any change the pet machine doesn't allow.
- **When a transition fails:**
  - Wrong actor → 403 (`NOT_PET_OWNER` / `NOT_APPLICANT`).
  - Someone who is neither applicant nor owner → 404 `APPLICATION_NOT_FOUND`, because applications are private.
  - A final state → 409 `INVALID_STATUS_TRANSITION`.
  - An adopted pet → 409 `PET_NOT_AVAILABLE`.
- **Deleting a pet** is blocked by pending or accepted applications (409 `PET_HAS_ACTIVE_APPLICATIONS`). Otherwise its rejected and withdrawn applications are deleted with it, in one transaction.
- **Adopted pets are read-only** (`isPetEditable` in the shared lib). Every owner write to details or photos (`PUT /api/pets/:id` and the five photo routes) filters on `{ _id, owner, status: { $ne: 'adopted' } }` in the same atomic update, so a pet adopted after the form was loaded can't be changed; the photo routes also check it in `requirePetOwner`, before the upload is read. When nothing matched, the controller answers 404 `PET_NOT_FOUND`, then 403 `NOT_PET_OWNER`, then 409 `PET_ADOPTED`, in that order, so only the owner learns the reason. Status changes (`transitionPetStatus`) and admin moderation (`hiddenAt`) are separate paths and unaffected.

### Accepting an application (one transaction)

```mermaid
sequenceDiagram
  autonumber
  participant O as Pet owner
  participant C as application.controller
  participant S as application.service
  participant DB as MongoDB (transaction)

  O->>C: POST /api/applications/:id/accept
  C->>S: transitionApplication(id, userId, 'accept')
  S->>S: role check (outside the transaction): owner? → else 403 / 404
  S->>DB: start transaction
  S->>DB: lockPet: write pet.updatedAt (a concurrent transaction on this pet now conflicts)
  S->>DB: pet must be pending, else 409 PET_NOT_AVAILABLE
  S->>DB: application must still be pending, else 409 INVALID_STATUS_TRANSITION
  S->>DB: application → accepted (conditional update)
  S->>DB: other pending applications for the pet → rejected
  S->>DB: pet pending → adopted
  alt any step fails
    DB-->>S: abort: no change is kept
  else
    DB-->>S: commit: all changes visible together
  end
  S-->>O: 200 owner view, or the error
```

- **Concurrency:** the first write locks the pet, so two simultaneous acceptances (or a withdraw racing a reject) can't both act on stale data. MongoDB raises a write conflict, `connection.transaction()` retries the losing transaction, and the retry sees the committed result (409). The unique "one accepted per pet" index is the final guarantee.
- **The same pattern** (lock the pet, check, write, adjust the pet status) is used for submit, reject and withdraw, so the pet status stays consistent even when the last two pending applications end at the same moment.

### Messages and notifications

Replying in a conversation (`POST /api/conversations/:id/messages`, `sendReply` in `conversation.service.ts`). Starting one from the pet page (`POST /api/pets/:petId/conversations`, `sendMessageAboutPet`) is the same, except that it locks the pet first and applies the pet rules (hidden or missing → 404, own pet → 403, adopted → 409 for a new conversation).

```mermaid
sequenceDiagram
  autonumber
  actor S as Sender (browser)
  participant API as requireAuth → messageSend limit<br/>→ requireVerifiedEmail → validateBody
  participant CS as conversation.service
  participant NS as notification.service
  participant DB as MongoDB (one transaction)
  actor R as Recipient (browser)

  S->>API: POST /api/conversations/:id/messages { body }
  API->>CS: sendReply(id, userId from session, body)
  CS->>DB: update lastMessage where _id and the sender is a participant
  alt no match (foreign, guessed or missing id)
    CS-->>S: 404 CONVERSATION_NOT_FOUND
  else matched (this write also locks the conversation)
    opt the sender also wrote the previous message (not an answer)
      CS->>DB: lockUser(sender), count unanswered messages
      CS-->>S: 409 UNANSWERED_MESSAGES_LIMIT if 5 already wait
    end
    CS->>DB: insert the message
    CS->>NS: mark the sender's own notification for this conversation read
    CS->>NS: notifyMessage: upsert one unread notification for the recipient
    DB-->>CS: commit (or abort: no message, no notification)
    CS-->>S: 201 message view
  end
  Note over R: No push: the bell refetches GET /api/notifications<br/>(30 s stale time, on focus, navigation and opening the panel)
  R->>R: open the notification → the conversation page
```

- **Application events** use the same mechanism: `application.service.ts` calls `notifyApplicationEvents` inside the submit, accept and reject transactions (including the automatic rejections when another application is accepted), so a rolled-back change leaves no notification.
- **What notifications are not:** no email, push or WebSocket delivery, and no per-conversation unread marker; reading a conversation without replying leaves its notification unread (requirements "Known limitations").

### 5b. Administration

Admins see platform-wide counts, users, pets, applications and the audit log; they change roles, suspend and reinstate users, and hide and restore listings. Applications stay **read-only**: adoption decisions stay with owners and applicants (§5), so admins can't create a second accepted application or skip the pet lock. The application list leaves out the applicant's message.

| Endpoint (all behind `requireAdmin` + rate limits) | Purpose |
|---|---|
| `GET /api/admin/stats` | Users (total, admins, suspended), pets by status and hidden, applications by status, the 5 newest audited *changes* |
| `GET /api/admin/audit?action=&page=&pageSize=` | The audit log, newest first (not itself audited) |
| `GET /api/admin/users?search=&role=&status=&page=&pageSize=` | Users with role, suspension, pet and application counts; search matches name or email (escaped, any case); page size 20 (max 50). **Audited** (`users.viewed`) |
| `PUT /api/admin/users/:id/role` `{ role }` | Change a role |
| `POST /api/admin/users/:id/suspend` `{ reason? }` / `…/reinstate` | Suspend / lift a suspension |
| `GET /api/admin/pets?…&visibility=&owner=` | The pet list (public parameters, hidden pets included) with owners and `hiddenAt`; `owner` (a user id, admin-only, 400 `VALIDATION_FAILED` if malformed) is an exact match on the indexed `owner` field. **Audited** (`pets.viewed`; the filter name, never the id) |
| `POST /api/admin/pets/:id/hide` `{ reason? }` / `…/restore` | Hide / restore a listing |
| `GET /api/admin/applications?status=&page=&pageSize=` | All applications with pet, applicant and owner (no message). **Audited** (`applications.viewed`) |

**Rules** (in `user-role.service.ts` and `pet-moderation.service.ts`):
- Nobody changes their own role or suspends themselves.
- The last admin keeps the role.
- Admins can't be suspended; suspended users can't be made admins.
- Suspension keeps all data. A suspended applicant's pending applications stay pending: the owner can reject them, but accepting returns 409 `APPLICANT_SUSPENDED`.
- Hiding keeps the pet, its status and its applications; only new applications are refused (404, checked after the pet lock). The owner keeps seeing and managing it and can't unhide it (`hiddenAt` is in no input schema).

```mermaid
sequenceDiagram
  autonumber
  actor Op as Operator (server access)
  actor A as Admin (browser)
  participant CLI as pnpm admin:grant
  participant API as /api/admin/... (change)
  participant S as runAudited + service
  participant DB as MongoDB (transaction)

  Note over Op,CLI: First admin: the person registers in the app, then
  Op->>CLI: admin:grant <email> (dry run), then --yes
  CLI->>S: changeUserRole { target, role: admin, source: cli } (no actor)

  Note over A,API: Later: Users / Pets pages (confirmation dialog, optional reason)
  A->>API: role / suspend / reinstate / hide / restore + sid cookie
  API->>API: requireAdmin (role + suspension read now) → rate limit (30 changes / 15 min / admin) → validateBody
  API->>S: { target from URL, actor from session, source: admin-ui }
  S->>DB: user changes: write the role-change guard first, listings: lock the pet first
  S->>DB: actor still an active admin? else 403 ADMIN_REQUIRED
  S->>DB: rules (own account, last admin, admin/suspended, target exists)
  S->>DB: apply the change + append the audit entry (same transaction)
  DB-->>S: commit, or abort: nothing kept
  alt a rule refused it (AppError)
    S->>DB: append an audit entry with outcome denied + the error code
    S-->>API: 403 / 404 / 409 { code }
  else
    S-->>API: 200 (public user or pet)
  end
```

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

```mermaid
flowchart LR
  browser(["Browser"])

  subgraph pages["Cloudflare Pages (one origin)"]
    spa["Static Vite build<br/>dist/apps/web<br/>VITE_API_URL=/api"]
    fn["Pages Function /api/*<br/>functions/api/[[path]].ts<br/>→ apps/web/src/edge/api-proxy.ts"]
  end

  api["API Docker image<br/>(apps/api/Dockerfile)<br/>Render"]
  atlas[("MongoDB Atlas<br/>replica set")]
  cdn[("Cloudinary<br/>pet photos + CDN")]

  browser -- "loads SPA" --> spa
  browser -- "/api/* + sid cookie<br/>(same origin)" --> fn
  fn -- "forwards to API_ORIGIN<br/>+ X-Proxy-Secret, X-Proxy-Client-Ip" --> api
  api -- "Mongoose, sessions,<br/>transactions (TLS)" --> atlas
  api -- "signed upload / destroy<br/>(STORAGE_DRIVER=cloudinary)" --> cdn
  browser -- "img src: res.cloudinary.com/…" --> cdn
```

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

```mermaid
flowchart LR
  browser(["Browser<br/>http://127.0.0.1:4203"])
  scripts["pnpm qa:up / ps / logs / down<br/>(qa-compose.ts, never -v)<br/>pnpm qa:seed · pnpm qa:reset"]

  subgraph qa["docker-compose.qa.yml (project pet-adoption-qa, network pet-adoption-qa)"]
    direction TB
    qweb["web: nginx + Vite build<br/>127.0.0.1:4203 → 80<br/>healthy: GET /"]
    qapi["api (bundle, NODE_ENV=development)<br/>127.0.0.1:3336 → 3333<br/>healthy: GET /api/health<br/>emails → /tmp/pet-adoption-outbox"]
    qmongo[("mongodb: own server, replica set rs0<br/>database pet-adoption-qa<br/>127.0.0.1:27019 → 27017<br/>healthy: writable primary")]
    qdb[("volumes pet-adoption-qa_mongodb_data,<br/>pet-adoption-qa_mongodb_config")]
    qup[("volume pet-adoption-qa_uploads_data")]
  end

  browser -- "loads SPA" --> qweb
  browser -- "/api/* + /uploads/*<br/>(VITE_API_URL baked in at build)" --> qapi
  qapi -- "mongodb://mongodb:27017/pet-adoption-qa" --> qmongo
  qmongo --- qdb
  qapi --- qup
  qweb -. "starts after api is healthy" .-> qapi
  qapi -. "starts after mongodb is healthy" .-> qmongo
  scripts -- "docker compose -f … -p pet-adoption-qa" --> qa
  scripts -- "qa:seed: HTTP to 127.0.0.1:3336/api" --> qapi
  scripts -- "qa:seed confirms the demo accounts<br/>(users:verify, 127.0.0.1:27019);<br/>qa:reset: docker exec" --> qmongo
```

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

```mermaid
flowchart LR
  pw["Playwright (Chromium)<br/>apps/web-e2e"]
  web["Production build of the web app<br/>(vite build → dist/e2e/web)<br/>served by vite preview, localhost:4201"]
  api["Real API from source (tsx)<br/>localhost:3334"]
  db[("In-memory MongoDB replica set<br/>127.0.0.1:27031, empty on every run")]
  tmp[("Temporary uploads directory")]
  cli["admin:grant command<br/>(support/admin.ts)"]

  pw -- "drives the UI in a browser" --> web
  pw -- "test setup: register users,<br/>create pets, apply (support/api.ts)" --> api
  pw -- "make a test admin" --> cli
  cli --> db
  web -- "pages call VITE_API_URL" --> api
  api --> db
  api --> tmp
```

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

```mermaid
flowchart TB
  web["@pet-adoption/web · apps/web<br/>tags: none<br/>lint · typecheck · test · build · dev · preview"]
  api["@pet-adoption/api · apps/api<br/>tags: scope:api<br/>lint · typecheck · test · build · serve · prune"]
  e2e["@pet-adoption/web-e2e · apps/web-e2e<br/>tags: none<br/>lint · typecheck · e2e"]
  models["@pet-adoption/models · packages/shared/models<br/>tags: scope:shared, type:data<br/>lint · typecheck"]
  fn["functions/api/[[path]].ts<br/>Cloudflare Pages Function<br/>(not an Nx project)"]

  web -- "import (workspace:*)" --> models
  api -- "import (workspace:*), bundled inline" --> models
  e2e == "implicitDependencies<br/>(runs vite build apps/web by file path)" ==> web
  e2e == "implicitDependencies<br/>(runs tsx apps/api/src/main.ts, admin-role.ts)" ==> api
  fn -. "relative import of<br/>apps/web/src/edge/api-proxy.ts" .-> web
```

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
