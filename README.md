# Pet Adoption System

[![CI](https://github.com/BojanSovtic/pet-adoption-system/actions/workflows/ci.yml/badge.svg)](https://github.com/BojanSovtic/pet-adoption-system/actions/workflows/ci.yml)

**Live demo:** [pet-adoption-26o.pages.dev](https://pet-adoption-26o.pages.dev) · **Source:** [github.com/BojanSovtic/pet-adoption-system](https://github.com/BojanSovtic/pet-adoption-system)

A full-stack web application where people list pets that need a new home, other people apply to adopt them, and the person who listed the pet reviews the applications and accepts one.

It is a portfolio and learning project built with React, Express and MongoDB in a TypeScript Nx monorepo. The focus is on doing the fundamentals properly: server-side authorization, consistent state changes under concurrency, safe file uploads, automated tests at several levels and a working deployment.

> The live demo runs on free hosting tiers. Anyone can register an account to try it. Please don't enter real personal data.
>
> The live demo runs the latest release (`master`). Features finished on `develop` since then, such as pet locations, notifications and the privacy notice, appear there with the next release. The project is now in maintenance mode: see [docs/progress.md](docs/progress.md) for what is done, pending and deferred.

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Technical highlights](#technical-highlights)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Running locally](#running-locally)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Scope and limitations](#scope-and-limitations)

## Screenshots

| | |
|---|---|
| ![Pet list with species and profile filters, shown as removable chips](docs/screenshots/pet-list.png) | ![Pet page with a photo gallery, profile facts and the application form](docs/screenshots/pet-details.png) |
| ![Owner's applications filtered to pending, with Accept and Reject](docs/screenshots/owner-applications.png) | ![A conversation between the owner and an adopter about a pet](docs/screenshots/conversation.png) |
| <img src="docs/screenshots/notifications-mobile.png" alt="Notification panel on a phone" width="260"> <img src="docs/screenshots/pet-list-sr-mobile.png" alt="Pet list in Serbian on a phone" width="260"> | ![Admin view of all adoption applications](docs/screenshots/admin-applications.png) |

## Features

### Browsing (no account needed)

- Paginated pet list with name search, species, status, country and locality filters (the locality matches any spelling: case, diacritics and Serbian Cyrillic or Latin), collapsible profile filters (sex, good with children/dogs/cats, age range, time alone) shown as removable chips, and sorting by listing date, name or age in either direction. The search state lives in the URL, so the Back button and shared links keep it.
- Pet pages with a photo gallery and profile facts: species, age, sex, breed, how the pet gets along with children, dogs and cats, how long it can be left alone, where it is (country and town, village or neighbourhood, never an address) and how it can be handed over (pickup, meeting nearby or delivery, always at a public meeting place).
- A comparison of up to 3 pets side by side. Pets are picked from the list or their pages into a bar at the bottom of the page; the comparison itself has its own link, so it can be shared or reloaded.
- English and Serbian interface, switchable from the header.

### Accounts

- Registration and sign-in with email and password. Sessions last 7 days.
- Email confirmation: new accounts confirm their address through a single-use link before they can list a pet, apply or send messages.
- An account menu with My pets, Add a pet, Applications, Messages and My profile.
- A privacy notice (`/privacy`) describing what is stored, who sees it, the one session cookie and how to ask for a copy or deletion.
- Public About (`/about`), Terms of use (`/terms`) and Contact (`/contact`) pages, linked from the footer.
- Public member profiles (visible to signed-in users) that show only the name, join date and currently listed pets.

### Listing pets

- Any signed-in user can list a pet and becomes its owner. Only the owner can edit or delete it, and adopted pets become read-only.
- Up to 5 photos per pet (JPEG, PNG or WebP). The owner chooses which one is the main photo.
- A **My pets** page with every pet the user owns and its adoption status, searchable by name, filterable by status and sortable by date or name.

### Adoption applications

- Signed-in users apply for another person's pet with a short message and can withdraw a pending application.
- Owners see each applicant's name, email and message, and accept or reject the application.
- Accepting one application marks the pet as adopted and automatically rejects the other pending applications.
- Pet status (available → pending → adopted) follows the applications automatically and can't be set by hand.

### Messaging

- Text conversations between a pet's owner and an interested user, one per pet and person, visible only to the two participants.
- At most 5 messages can wait for a reply at once; answering someone is always possible.
- In-app notifications behind a bell in the header: new messages, new applications for your pets, and decisions on your applications. Each opens the related conversation, applications page or pet page.

### Reports

- Signed-in members with a confirmed email address can report another member's profile or a pet listing to the admins, choosing a reason and adding optional details. One open report per member and target; nobody can report themselves or their own pets.
- Only admins see reports. The reported member isn't notified, and a report hides or suspends nothing by itself.

### Administration

- An admin area for users with the `admin` role: platform statistics and lists of all users, pets and applications, and a queue of members' reports.
- Admins can grant or remove the admin role, suspend and reinstate accounts, hide or restore listings, and resolve or dismiss reports with an internal note. Nobody decides a report about themselves. Applications are read-only for admins, and adoption decisions stay with the pet's owner.
- Every admin change, refused change attempt and view of personal data is recorded in a hash-chained audit log, which `pnpm audit:verify` checks for tampering.
- The first admin is created from the command line. Registration never assigns a role.

All rules, including rate limits and edge cases, are in [docs/requirements.md](docs/requirements.md).

## Technical highlights

- **Consistent adoption decisions.** Submitting, accepting, rejecting and withdrawing each run in a MongoDB transaction that locks the pet first, with unique indexes as the final guarantee. Concurrency tests check that two simultaneous acceptances can't both succeed.
- **Shared state machines.** Application and pet statuses change only through explicit actions (`accept`, `reject`, `withdraw`) that are defined once in a shared TypeScript library. The API uses them to enforce the rules, and the UI uses them to decide which actions to show.
- **Authorization on the server.** Owner and applicant ids always come from the session, never from the request body. Role and suspension are read from the database on every request.
- **Session security.** Server-side sessions with an HttpOnly cookie, Argon2id password hashing, a new session id on sign-in, and `SameSite=Lax` cookies combined with an `Origin` check against CSRF.
- **Abuse limits.** Rate limits on sign-in and registration, per-user limits on every write, per-admin limits and a per-IP limit on all writes.
- **Safe photo uploads.** Files are checked by their content, not their name, and then decoded and re-encoded with sharp. This strips EXIF/GPS metadata, applies rotation and enforces pixel and size limits. The original uploaded bytes are never stored.
- **A single error contract.** The API returns stable error codes (`{ code, details? }`) and no display text. The web app translates the codes, including field-level validation errors.
- **Isolated tests.** API tests run against an in-memory MongoDB replica set, so transactions are real and no database setup is needed. Playwright tests start their own servers and use a throwaway database.

## Tech stack

| Area                 | Technologies                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Frontend             | React 19, TypeScript, Vite, React Router 7, TanStack Query, Zustand, Axios, Tailwind CSS 4 with shadcn/ui, react-i18next, zod |
| Backend              | Node.js 22, Express 4, express-session with connect-mongo, Argon2, multer with sharp, express-rate-limit, helmet, zod         |
| Database and storage | MongoDB 8 (replica set, for transactions) with Mongoose 9; pet photos on local disk or in Cloudinary                          |
| Shared code          | `@pet-adoption/models`: API types, constants and state machines, with no runtime dependencies                                 |
| Testing              | Vitest, Testing Library, Supertest, mongodb-memory-server, Playwright                                                         |
| Tooling              | Nx 23 monorepo, pnpm workspaces, esbuild (API bundle), ESLint, Prettier, Docker and Docker Compose, GitHub Actions            |
| Hosting (live demo)  | Cloudflare Pages (web app and an `/api` proxy Function), Render (API Docker image), MongoDB Atlas, Cloudinary                 |

## Architecture

```text
apps/api                 Express API (@pet-adoption/api)
apps/web                 React single-page app (@pet-adoption/web)
apps/web-e2e             Playwright end-to-end tests (@pet-adoption/web-e2e)
packages/shared/models   Types and rules shared by the API and the web app (@pet-adoption/models)
functions/api            Cloudflare Pages Function that forwards /api requests to the API
docs/                    Project documentation
```

- **Monorepo.** Both apps depend on `@pet-adoption/models` and on nothing else in the workspace; the web app and the API never import each other. Linting rejects relative imports across projects, the library's `package.json` `exports` allow only its entry point, and pnpm links only declared workspace packages. Nx tags exist but don't restrict anything yet ([architecture.md §7](docs/architecture.md#7-nx-workspace-and-module-boundaries)).
- **Web app.** A Vite-built React SPA organized into feature folders (`pets`, `applications`, `messages`, `notifications`, `users`, `reports`, `auth`, `admin`), each with `api/` (one function per endpoint and its query keys), `pages/`, `components/` and, where needed, `hooks/`, `utils/` and `stores/`. It talks to the API over JSON with Axios. The base URL comes from `VITE_API_URL`, and the session cookie is sent with each request. TanStack Query handles caching, retries and error handling; React Router only chooses the page. State is kept by kind: server data in TanStack Query, shareable state (list filters, the comparison) in the URL, and the one piece of temporary UI state shared across pages, the comparison shortlist, in a small in-memory Zustand store.
- **API.** An Express app with routes, controllers, services and Mongoose models per feature. It validates every request with zod, authenticates and authorizes it, applies rate limits, runs adoption changes in transactions, and processes and stores photos. Errors go through one error handler that returns the shared error format.
- **Database.** MongoDB stores users, sessions, pets, applications, conversations, messages, notifications, ratings, reports and the admin audit log. It must run as a replica set because adoption decisions use transactions.
- **Photo storage.** Photos go through a small `FileStorage` interface. Local development and Docker QA store them on disk. The live demo stores them in Cloudinary, because the API host has no persistent disk. MongoDB keeps only the storage keys.

In the live demo, the browser loads the app from Cloudflare Pages and sends API requests to the same origin. A Pages Function forwards them to the API on Render, and the API refuses requests that don't come through the proxy. Keeping a single origin lets the `SameSite=Lax` session cookie work without cross-site cookies.

```mermaid
flowchart LR
  browser([Browser])
  subgraph cf[Cloudflare Pages]
    spa[React app<br/>static build]
    fn[Pages Function<br/>/api proxy]
  end
  api[Express API<br/>Render, Docker]
  db[(MongoDB Atlas)]
  photos[(Cloudinary)]

  browser -- page load --> spa
  browser -- "/api/* + session cookie" --> fn
  fn --> api
  api --> db
  api -- upload / delete --> photos
  browser -- photo URLs --> photos
```

This is a simplified overview. The detailed diagrams are in [docs/diagrams](docs/diagrams/README.md), indexed by feature, by question and by diagram type: the system and Nx projects, a request from page to database, sign-in, email confirmation and permissions, the data model, the adoption workflow and ratings, messaging and notifications, photo uploads, administration and the environments. The explanations behind them are in [docs/architecture.md](docs/architecture.md).

## Running locally

### Prerequisites

- Node.js 22
- pnpm 12 (CI uses 12.3.4)
- Docker (Docker Desktop on Windows and macOS), which runs the development MongoDB
- Git

Run all commands from the repository root.

### 1. Install and configure

```sh
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

In `apps/api/.env`, set **`SESSION_SECRET`** to at least 32 random characters. This is the only value you need to change, and the API refuses to start without it. You can generate one with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

The other defaults already match the local setup: MongoDB on port 27018, the API on 3333 and the web app on 4200. The optional settings are described in [apps/api/.env.example](apps/api/.env.example), including log level, photo storage (`STORAGE_DRIVER`, Cloudinary), email (`EMAIL_DRIVER`: by default emails are written as JSON files to `apps/api/outbox/` instead of being sent) and an audit-log signing key (`AUDIT_HMAC_KEY`). None of them are needed for local development.

### 2. Start MongoDB, the API and the web app

```sh
docker compose up -d                  # MongoDB 8 as a single-node replica set on port 27018
pnpm nx serve @pet-adoption/api       # API at http://localhost:3333/api
pnpm nx dev @pet-adoption/web         # web app at http://localhost:4200 (second terminal)
```

On the first start, MongoDB initializes its replica set, which takes a few seconds. `docker compose ps` shows the container as `healthy` when it is ready.

### 3. Load demo data (optional)

The development database starts empty. While the API is running, you can load the demo data with:

```sh
pnpm dev:seed
```

This adds 4 users, 14 pets, 13 applications covering every status, and 3 short conversations. It goes through the normal API and only adds what is missing, so it is safe to run again. The accounts are described in [Demo accounts](#demo-accounts); all four use the local demo password `demo-password`. The development database has no reset command: it may hold your own data.

### 4. Make yourself an admin (optional)

Register in the app, then run:

```sh
pnpm admin:grant you@example.com          # dry run: shows the target database and the change
pnpm admin:grant you@example.com --yes    # applies it
```

The command uses `MONGODB_URI` from `apps/api/.env` or the environment, so check the database shown in the dry run before you add `--yes`. After that, the **Admin** item appears in the account menu.

### Confirming email addresses

New accounts must confirm their email address before they can post, apply or send messages. In development, emails are files in `apps/api/outbox/`. To confirm an account that can't receive its email (the seeds do this for the demo accounts):

```sh
pnpm users:verify you@example.com          # dry run: shows the target database and the change
pnpm users:verify you@example.com --yes    # applies it
```

### Stopping and data

Stop the API and the web app with Ctrl+C. `docker compose stop` stops MongoDB and keeps its data. The development data lives in the Docker volume `pet-adoption-system_mongodb_data`, with photos in `apps/api/uploads/`.

> `docker compose down -v` and Docker's "purge data" options delete that volume, including your development database.

### Docker QA environment (optional)

A separate Docker stack runs the production images: the Vite build served by nginx and the bundled API. It has its own MongoDB server, database and volumes, so it never touches your development data. Use it for manual testing and for showing the app with demo data. All `qa:*` scripts always target this stack and refuse options that would delete volumes.

**Prerequisites:** Docker Desktop running, `pnpm install` done, ports 4203, 3336 and 27019 free, and a root `.env` copied from `.env.example` with `QA_SESSION_SECRET` set to 32+ random characters (generate it like `SESSION_SECRET` above; Compose refuses to start without it). Nothing else is needed: the QA settings are in `docker-compose.qa.yml`.

**Start, check and seed:**

```sh
pnpm qa:up       # builds both images and starts the stack in the background; rerun after code changes
pnpm qa:ps       # repeat until mongodb, api and web are all "healthy" (the first build takes a few minutes)
pnpm qa:seed     # loads the demo data (the API must be healthy)
```

Then open **http://127.0.0.1:4203** and sign in with a [demo account](#demo-accounts). `pnpm qa:logs` follows the logs (`pnpm qa:logs api` for one service).

**Use `127.0.0.1`, not `localhost`.** The web image calls the API at `http://127.0.0.1:3336/api` (baked in at build time) and the QA API accepts only the origin `http://127.0.0.1:4203`. A page opened at `localhost:4203` is a different origin and site: its requests are refused and the session cookie isn't sent. The different host name also keeps QA cookies apart from the development cookies on `localhost`, since cookies aren't separated by port.

**Seeding again:** `qa:seed` checks what exists before each step and only adds what is missing; it never edits or deletes. Running it twice is safe, but it doesn't undo changes made while testing. If demo data is in a state it can't continue from, it reports the conflict and suggests `pnpm qa:reset --yes`. For a known starting point, reset first.

**Reset and seed again:**

```sh
pnpm qa:reset          # dry run: shows the document, photo and email counts it would delete
pnpm qa:reset --yes    # deletes them
pnpm qa:seed
```

- **Deletes:** every document in every collection of the `pet-adoption-qa` database (accounts including any QA admin, sessions, pets, applications, conversations, messages, notifications, the audit log and confirmation tokens), every file in the photo volume `pet-adoption-qa_uploads_data`, and the emails written by the QA API. Browsers signed in to QA are signed out.
- **Keeps:** the collections and indexes, the Docker volumes, containers, images and network, the development database and everything outside the QA stack. The sign-in rate-limit counters are in the API's memory and survive a reset; `pnpm qa:down` then `pnpm qa:up` clears them.
- **Refuses, changing nothing,** unless both QA containers are running, belong to the `pet-adoption-qa` Compose project, have the QA volumes mounted and the API points at the QA database.

**Stop:** `pnpm qa:down` removes the containers and the network and keeps the volumes (database and photos); `pnpm qa:up` brings everything back. The QA emails are lost, because they live in the container. Deleting the QA volumes themselves is a manual Docker step that the scripts deliberately don't offer.

**An admin in QA** (the seed creates none). Register `admin@qa.example.com` in the QA app, then in PowerShell:

```powershell
$env:MONGODB_URI = "mongodb://127.0.0.1:27019/pet-adoption-qa?directConnection=true"
pnpm admin:grant admin@qa.example.com          # dry run: check that it shows 127.0.0.1:27019/pet-adoption-qa
pnpm admin:grant admin@qa.example.com --yes
Remove-Item Env:MONGODB_URI                     # later commands use apps/api/.env again
```

**Emails:** the QA API never sends email. It writes each one as a JSON file in its container:

```sh
docker exec pet-adoption-qa-api sh -c "cat /tmp/pet-adoption-outbox/*.json"
```

### Demo accounts

`pnpm dev:seed` and `pnpm qa:seed` create the same four accounts, all with the password `demo-password` and a confirmed email address. All four have the ordinary `user` role; none is an admin. The names in brackets are their roles in the [manual test cases](#manual-testing).

| Account                   | In the demo data                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ana@demo.example.com`    | "Owner": lists 9 of the 14 pets, receives applications in every status, has three conversations                   |
| `jelena@demo.example.com` | "Adopter": applications in several statuses (one accepted, one withdrawn), a conversation with Ana about Max      |
| `luka@demo.example.com`   | "Adopter 2": one accepted, one rejected and one automatically rejected application, an unanswered question to Ana |
| `marko@demo.example.com`  | "Another user": lists the other 5 pets and has two pending applications for Ana's pets                            |

### Environments at a glance

|           | Local development                  | Docker QA                             | E2E tests                        | Live demo                             |
| --------- | ---------------------------------- | ------------------------------------- | -------------------------------- | ------------------------------------- |
| Web app   | http://localhost:4200 (Vite dev)   | http://127.0.0.1:4203 (nginx)         | http://localhost:4201 (build)    | Cloudflare Pages                      |
| API       | http://localhost:3333              | http://127.0.0.1:3336                 | http://localhost:3334            | Render, only through the `/api` proxy |
| MongoDB   | Docker, port 27018, `pet-adoption` | Docker, port 27019, `pet-adoption-qa` | in memory, new on every run      | MongoDB Atlas                         |
| Code      | source, reloaded on change         | images, rebuilt by `qa:up`            | source API, production web build | released images                       |
| Photos    | `apps/api/uploads/`                | Docker volume                         | temporary directory              | Cloudinary                            |
| Emails    | files in `apps/api/outbox/`        | files in the API container            | files in a temporary directory   | sent through Brevo                    |
| Demo data | `pnpm dev:seed`                    | `pnpm qa:seed`                        | none (tests create their own)    | maintained by the owner               |
| Reset     | none (by hand)                     | `pnpm qa:reset --yes`                 | automatic                        | none                                  |

Because the local environments use different ports and data, they can run at the same time.

## Testing

| Level             | Tools                                    | What it covers                                                                                                                                 |
| ----------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit / component  | Vitest, Testing Library                  | Web components, hooks and form validation, with the HTTP layer replaced by a mock adapter, and the Pages proxy logic                           |
| API / integration | Vitest, Supertest, mongodb-memory-server | HTTP endpoints against a real in-memory MongoDB replica set: authorization, validation, rate limits, transactions and concurrency, and uploads |
| End-to-end        | Playwright, axe                          | Key user journeys in a browser against a production build of the web app, with its own API and a throwaway database; automated WCAG A/AA scans |

```sh
pnpm nx run-many -t lint typecheck test build   # all lint, typecheck, unit/API test and build targets
pnpm nx test @pet-adoption/api                  # one project's tests
pnpm exec playwright install chromium           # once, before the first E2E run (and after a Playwright upgrade)
pnpm nx e2e @pet-adoption/web-e2e               # Playwright E2E (starts its own servers)
pnpm nx e2e @pet-adoption/web-e2e -- --grep @a11y   # only the accessibility scans
```

Nx caches the E2E result and reruns it when the web app, the API, the shared library or the tests change. Add `--skip-nx-cache` to force a rerun anyway.

Every E2E run that includes the accessibility scans writes a readable report with annotated screenshots to `apps/web-e2e/test-results/accessibility-report/report.md` (open it in a Markdown preview).

None of these need a running MongoDB or `.env` files. On the first run, the API tests download a MongoDB binary.

[GitHub Actions](.github/workflows/ci.yml) runs on every push and pull request to `master` and `develop`. The first job runs a production dependency audit and then lint, typecheck, tests and builds. A second job runs the E2E tests and uploads traces and screenshots when a test fails.

### Manual testing

Manual tests run on the [Docker QA environment](#docker-qa-environment-optional) with its seeded demo data. The cases, with preconditions, steps and expected results, are in [docs/manual-qa-test-cases.csv](docs/manual-qa-test-cases.csv) (filterable in Excel). The roles in the cases ("Owner", "Adopter", ...) are the [demo accounts](#demo-accounts); "Visitor" is signed out. For several users at once, use a normal window, a private window and a second browser.

| When                                                                    | Run                                                                                                                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After a change users will notice                                        | The `Smoke` cases, plus the cases whose `Run When Changed` has the changed area's tag and whose `Automation Coverage` is "Partially covered" or "Manual only" |
| After changing Dockerfiles, Compose files, `nginx.conf` or env handling | The `Docker` cases                                                                                                                                            |
| Before a release or a merge to `master`, and about once a month         | `pnpm qa:reset --yes` and `pnpm qa:seed`, then `Smoke`, `Release` and `Docker`                                                                                |
| When a full run isn't practical                                         | `Smoke` plus the `Release` cases of one area, a different area each time                                                                                      |
| After deploying the live demo                                           | The smoke test in [docs/deployment.md](docs/deployment.md#smoke-test)                                                                                         |

- **Tags** are feature areas (`auth`, `pets`, `pet-list`, `uploads`, `applications`, `messaging`, `profiles`, `admin`, `i18n`). Less obvious ones: `http` (web API client, query client, API error handler and validation), `routing` (router, app shell), `docker` (images, Compose, nginx, env, QA scripts) and `demo-scripts` (`apps/api/src/scripts`).
- **Seed data:** some cases change seeded data for good (their preconditions say so); reset QA to repeat them. Run AUTH-010 last: it triggers the sign-in limit (`pnpm qa:down` and `pnpm qa:up` reset the counters and keep the data).
- **Failures:** fix them, or record them under open issues in [docs/progress.md](docs/progress.md); afterwards rerun the failed cases and the smoke cases.
- **New features:** add cases for new user-visible behaviour with a new ID, update cases whose steps or texts changed, and update `Automation Coverage` when a case gets automated tests. Never reuse or renumber IDs.
- **Not covered by hand:** HTTP 500 responses, two decisions at the same instant, the write rate limits and 7-day session expiry. The API tests cover the first three.

## Deployment

The [live demo](https://pet-adoption-26o.pages.dev) runs on managed free tiers:

| Component             | Provider         | Role                                                                               |
| --------------------- | ---------------- | ---------------------------------------------------------------------------------- |
| Web app and API proxy | Cloudflare Pages | Serves the static Vite build. A Pages Function forwards `/api` requests to the API |
| API                   | Render           | Runs the API's Docker image ([apps/api/Dockerfile](apps/api/Dockerfile))           |
| Database              | MongoDB Atlas    | Hosted MongoDB replica set                                                         |
| Photos                | Cloudinary       | Stores the re-encoded pet photos and serves them to browsers                       |

The settings these services need are documented, without real values, in [.env.render.example](.env.render.example). Releases, the smoke test, rollback and backups are in [docs/deployment.md](docs/deployment.md#live-demo-managed-hosting).

The repository also contains a self-hosted alternative that was prepared and tested locally but not used for the demo: the same Docker images behind Caddy on a single VM ([docker-compose.prod.yml](docker-compose.prod.yml), [Caddyfile](Caddyfile)). It is described in [docs/deployment.md](docs/deployment.md).

## Documentation

| Document                                                     | Contents                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| [docs/requirements.md](docs/requirements.md)                 | Roles, workflows, business rules, rate limits and known limitations                                             |
| [docs/architecture.md](docs/architecture.md)                 | How the system, request pipeline, auth, data model and workflows work; how the API code is organised            |
| [docs/diagrams](docs/diagrams/README.md)                     | Mermaid diagrams, indexed by feature, by question and by diagram type                                           |
| [docs/design-system.md](docs/design-system.md)               | UI tokens, components and form conventions                                                                      |
| [docs/production-readiness.md](docs/production-readiness.md) | Security controls in place and the gaps before real users                                                       |
| [docs/deployment.md](docs/deployment.md)                     | Operating the live demo, and the self-hosted deployment plan and configuration reference                        |
| [docs/account-deletion.md](docs/account-deletion.md)         | How a privacy or deletion request is handled by hand (the app has no self-service deletion)                     |
| [docs/progress.md](docs/progress.md)                         | Current status: released, done on `develop`, pending verification, open decisions and deferred ideas            |
| [CLAUDE.md](CLAUDE.md)                                       | Coding conventions, invariants that are easy to break, and the testing policy                                   |

## Scope and limitations

This is a portfolio project, not a service for real adoptions. It has no organization behind it, a privacy notice but no legal review, and it is hosted on free tiers. Some features a real service would need are out of scope for now:

- No password reset, account editing or self-service account deletion (deletion requests are handled by hand), and no fixed data-retention periods.
- Messaging is basic: text only, with in-app notifications but no email notifications, per-conversation unread counts or live updates.
- Reports cover members and listings, not ratings or messages, and the reporter isn't told the outcome.
- Rate limits are kept in memory, which suits a single API instance.

The full list is in [docs/requirements.md](docs/requirements.md#known-limitations).
