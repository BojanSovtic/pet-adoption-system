# System

What the application is made of and how its parts depend on each other. Ports, hosts and per-environment drivers are in [environments.md](environments.md); the explanations and rules are in [architecture.md §1](../architecture.md#1-system-architecture) and [§7](../architecture.md#7-nx-workspace-and-module-boundaries).

Back to the [diagram index](README.md).

## System overview

- **Kind:** Overview. It leaves out environment details: the hosted demo puts a proxy in front of the API, and the photo and email drivers differ per environment ([environments.md](environments.md)).
- **Question:** Which parts make up the application, and what does each one talk to?
- **Code:** [apps/web](../../apps/web/src), [apps/api/src/app.ts](../../apps/api/src/app.ts), [packages/shared/models](../../packages/shared/models/src/index.ts), [apps/api/src/scripts/admin](../../apps/api/src/scripts/admin), [core/storage](../../apps/api/src/core/storage/index.ts), [core/email](../../apps/api/src/core/email/index.ts)
- **Rules:** [architecture.md §1](../architecture.md#1-system-architecture)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart LR
  accTitle: System overview
  accDescr: The browser loads the React app, calls the Express API and loads photos. The API uses MongoDB, photo storage and an email sender. Both apps import the shared models library. An operator runs command-line tools that connect to MongoDB directly.

  browser(["Browser"])
  web["apps/web<br/>React single-page app"]
  api["apps/api<br/>Express API"]
  models["packages/shared/models<br/>types, limits, state machines"]
  photos[("Photo storage<br/>disk or Cloudinary")]
  email[("Email sender<br/>outbox files or Brevo")]
  mongo[("MongoDB<br/>replica set")]
  operator(["Operator"])
  cli["apps/api/src/scripts/admin<br/>admin:grant, users:verify,<br/>audit:verify"]

  browser -- "loads the app" --> web
  web -. "imports types" .-> models
  browser -- "/api/* JSON + sid cookie" --> api
  api -. "imports, bundled inline" .-> models
  browser -- "photo URLs" --> photos
  api -- "save / delete files" --> photos
  api -- "confirmation emails" --> email
  api -- "Mongoose, sessions,<br/>transactions" --> mongo
  operator -- "runs" --> cli
  cli -- "direct connection<br/>(MONGODB_URI)" --> mongo
```

- Dashed arrows are build-time imports, solid arrows runtime calls. The apps, the shared library and the scripts all live in one Nx workspace; its projects and their boundaries are in [Nx projects](#nx-projects).
- **Photo URLs:** with disk storage the API serves the files at `/uploads`; with Cloudinary, browsers load them from Cloudinary's CDN.
- **Command-line tools** connect to MongoDB directly and reuse the API's services: `admin:grant` / `admin:revoke` call `changeUserRole`, `users:verify` calls `verifyUserEmail`, `audit:verify` calls `verifyAuditChain`. Demo and QA scripts (`scripts/demo`, `scripts/qa`) are left out.

## Nx projects

- **Kind:** Implementation
- **Question:** Which Nx projects exist, and which edges does the Nx graph contain?
- **Code:** [apps/web-e2e/package.json](../../apps/web-e2e/package.json) (`implicitDependencies`), [apps/api/package.json](../../apps/api/package.json) and [packages/shared/models/package.json](../../packages/shared/models/package.json) (`nx.tags`), [functions/api](../../functions/api)
- **Rules:** [architecture.md §7](../architecture.md#7-nx-workspace-and-module-boundaries) (what is enforced, and by what)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Nx projects
  accDescr: The web app and the API import the shared models library. The E2E project depends on both apps through implicit dependencies. The Cloudflare Pages Function, which is not an Nx project, imports a file from the web app.

  fn["functions/api<br/>Pages Function, not an Nx project"]
  web["@pet-adoption/web<br/>no tags"]
  api["@pet-adoption/api<br/>tag scope:api"]
  e2e["@pet-adoption/web-e2e<br/>no tags"]
  models["@pet-adoption/models<br/>tags scope:shared, type:data"]

  web -- "import" --> models
  api -- "import, bundled inline" --> models
  e2e == "implicitDependencies" ==> web
  e2e == "implicitDependencies" ==> api
  fn -. "relative import of<br/>src/edge/api-proxy.ts" .-> web
```

- **Solid arrows** are imports Nx finds itself. **Thick arrows** are declared by hand: the E2E project starts both apps by file path instead of importing them. **The dashed arrow** is an import Nx can't see.
- `pnpm nx show project <name>` lists a project's targets; `pnpm nx graph` draws the live graph.
