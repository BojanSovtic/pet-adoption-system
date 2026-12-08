# Environments

Where the application runs and what each environment uses for the database, photos and email. The explanations are in [architecture.md §6](../architecture.md#6-runtime-environments); hosting settings in [deployment.md](../deployment.md); commands in the [README](../../README.md#running-locally).

Back to the [diagram index](README.md).

| Environment       | Web              | API              | MongoDB                   | Photos              | Email                                           |
| ----------------- | ---------------- | ---------------- | ------------------------- | ------------------- | ----------------------------------------------- |
| Local development | `localhost:4200` | `localhost:3333` | Docker, port 27018        | `apps/api/uploads`  | `apps/api/outbox` (JSON files)                  |
| Docker QA         | `127.0.0.1:4203` | `127.0.0.1:3336` | Own container, port 27019 | Docker volume       | `/tmp/pet-adoption-outbox` in the API container |
| E2E               | `localhost:4201` | `localhost:3334` | In memory, port 27031     | Temporary directory | Temporary outbox directory                      |
| Hosted demo       | Cloudflare Pages | Render           | MongoDB Atlas             | Cloudinary          | Brevo                                           |

## Hosted demo

- **Kind:** Implementation
- **Question:** How does a request from the browser reach the hosted API, and which external services does the API use?
- **Code:** [functions/api](../../functions/api), [api-proxy.ts](../../apps/web/src/edge/api-proxy.ts), [require-proxy-secret.ts](../../apps/api/src/core/middleware/require-proxy-secret.ts), [.env.render.example](../../.env.render.example)
- **Rules:** [architecture.md §6 "Hosted demo"](../architecture.md#hosted-demo), [deployment.md](../deployment.md)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Hosted demo
  accDescr: The browser loads the app from Cloudflare Pages and sends API requests to the same origin, where a Pages Function forwards them with a proxy secret to the API on Render. The API uses MongoDB Atlas, uploads photos to Cloudinary and sends confirmation emails through Brevo. Browsers load photos from Cloudinary.

  browser(["Browser"])

  subgraph pages["Cloudflare Pages, one origin"]
    spa["Static web build<br/>VITE_API_URL=/api"]
    fn["Pages Function /api/*<br/>proxyApiRequest"]
  end

  subgraph external["Managed services"]
    api["API Docker image<br/>Render"]
    atlas[("MongoDB Atlas<br/>replica set")]
    cdn[("Cloudinary<br/>photos and CDN")]
    brevo["Brevo<br/>transactional email"]
  end

  browser -- "loads the app" --> spa
  browser -- "/api/* + sid cookie" --> fn
  fn -- "X-Proxy-Secret,<br/>X-Proxy-Client-Ip" --> api
  api -- "Mongoose, sessions" --> atlas
  api -- "signed upload, destroy" --> cdn
  api -- "HTTPS API" --> brevo
  browser -- "photo URLs" --> cdn
```

- **One origin** keeps the `SameSite=Lax` session cookie first-party: the browser never calls the Render host directly.
- **The API refuses requests without the proxy secret** (403 `PROXY_REQUIRED`), except Render's health check on `/api/health`.
- **Brevo** sends only the email-confirmation messages ([auth.md](auth.md#confirming-an-email-address)), with a daily cap of 250 attempts. Its key is set only on Render.
- **The README's diagram** is a simpler version of this one, for a first look.

## Local development

- **Kind:** Implementation
- **Question:** What runs where on a developer's computer?
- **Code:** [docker-compose.yml](../../docker-compose.yml), [apps/api/.env.example](../../apps/api/.env.example), [apps/web/.env.example](../../apps/web/.env.example)
- **Rules:** [README "Running locally"](../../README.md#running-locally), [architecture.md §6](../architecture.md#6-runtime-environments)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Local development
  accDescr: The browser loads the web app from the Vite dev server on port 4200 and calls the API on port 3333 directly. The API, run with Nx, uses MongoDB in a Docker container on port 27018 and writes photos and emails to folders in apps/api.

  browser(["Browser"])
  web["pnpm nx dev<br/>@pet-adoption/web<br/>localhost:4200"]
  api["pnpm nx serve<br/>@pet-adoption/api<br/>localhost:3333"]
  mongo[("docker compose up -d<br/>MongoDB, replica set, port 27018")]
  files[("apps/api/uploads<br/>apps/api/outbox")]

  browser -- "loads the app" --> web
  browser -- "/api/* + sid cookie, CORS" --> api
  api --> mongo
  api -- "photos and emails as files" --> files
```

- **No proxy:** the web app calls `VITE_API_URL` directly. Ports 4200 and 3333 are different origins but the same site, so the API allows CORS with credentials and the session cookie still flows.
- **Never run `docker compose down -v`** on the main project: it deletes the development database.

## Docker QA stack

- **Kind:** Implementation
- **Question:** Which containers make up the QA environment, and how do the `pnpm qa:*` scripts reach them?
- **Code:** [docker-compose.qa.yml](../../docker-compose.qa.yml), [scripts/qa](../../apps/api/src/scripts/qa)
- **Rules:** [architecture.md §6 "Docker QA stack"](../architecture.md#docker-qa-stack), [README "Docker QA environment"](../../README.md#docker-qa-environment-optional)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Docker QA stack
  accDescr: The browser loads the QA web container on port 4203 and calls the QA API on port 3336. The API uses its own MongoDB container on port 27019 and its own volumes. The qa scripts run Docker Compose with the QA file and project, seed through the API and confirm accounts directly in MongoDB.

  browser(["Browser<br/>127.0.0.1:4203"])
  scripts["pnpm qa:up, ps, logs, down<br/>qa:seed, qa:reset"]

  subgraph qa["docker-compose.qa.yml, project pet-adoption-qa"]
    qweb["web: nginx + Vite build<br/>127.0.0.1:4203"]
    qapi["api: NODE_ENV=development<br/>127.0.0.1:3336, outbox in /tmp"]
    qmongo[("mongodb: replica set rs0<br/>127.0.0.1:27019")]
    volumes[("QA volumes<br/>database and uploads")]
  end

  browser -- "loads the app" --> qweb
  browser -- "/api/* + /uploads/*" --> qapi
  qapi --> qmongo
  qapi -- "uploads" --- volumes
  qmongo -- "database" --- volumes
  scripts -- "qa:seed over HTTP" --> qapi
  scripts -- "qa:seed confirms accounts,<br/>qa:reset empties data" --> qmongo
```

- **Isolated:** its own MongoDB server, network and volumes; it shares nothing with the development database. All three ports are bound to `127.0.0.1`.
- **The `qa:up`, `ps`, `logs` and `down` scripts** run `docker compose` with this file and project name, so they never touch the development containers.
- **Start order:** MongoDB, then the API, then the web, each after the previous one is healthy. `pnpm qa:up` returns immediately; `pnpm qa:ps` shows when all three are healthy.
- **The scripts refuse `-v`,** and `qa:reset` checks the project, volumes and database before emptying data; it never deletes volumes.

## E2E tests

- **Kind:** Implementation
- **Question:** What does a Playwright run start, and how do tests set up users, admins and confirmed email addresses?
- **Code:** [playwright.config.ts](../../apps/web-e2e/playwright.config.ts), [support/config.ts](../../apps/web-e2e/src/support/config.ts), [support/start-api.ts](../../apps/web-e2e/src/support/start-api.ts), [support/api.ts](../../apps/web-e2e/src/support/api.ts), [support/admin.ts](../../apps/web-e2e/src/support/admin.ts)
- **Rules:** [architecture.md §6 "E2E tests"](../architecture.md#e2e-tests)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: E2E test environment
  accDescr: Playwright drives a production build of the web app on port 4201, which calls a real API on port 3334. The API uses an in-memory MongoDB replica set, a temporary uploads directory and an email outbox directory. Test setup registers users through the API, reads confirmation links from the outbox and runs the admin grant command against the database.

  pw["Playwright, Chromium<br/>apps/web-e2e"]
  web["Web production build<br/>vite preview, localhost:4201"]
  api["API from source<br/>localhost:3334"]
  db[("In-memory MongoDB<br/>replica set, port 27031")]
  uploads[("Temporary uploads<br/>directory")]
  outbox[("Email outbox<br/>temporary directory")]
  cli["admin:grant<br/>support/admin.ts"]

  pw -- "drives the UI" --> web
  web -- "VITE_API_URL" --> api
  pw -- "setup: register, create pets,<br/>apply (support/api.ts)" --> api
  api --> db
  api --> uploads
  api -- "confirmation emails" --> outbox
  pw -- "reads the confirmation token" --> outbox
  pw -- "make a test admin" --> cli
  cli --> db
```

- **Isolated:** Playwright starts both servers itself and never reuses running ones; the database is empty on every run and the outbox and uploads directories are recreated.
- **Users confirm their email like real users:** the test registers through the API, reads the token from the newest outbox email for that address and posts it to the confirm endpoint. Admins are made with the real `admin:grant` command.
- **Production settings where they matter:** the web is the production build, and the API uses the production Argon2 parameters. It runs without `NODE_ENV=production`, which would require HTTPS and a proxy.
