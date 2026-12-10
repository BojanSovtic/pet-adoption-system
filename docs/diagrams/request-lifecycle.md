# Request lifecycle

How a request travels from a page in the browser to MongoDB and back. The rules behind each step are in [architecture.md §2](../architecture.md#2-request-lifecycle).

Back to the [diagram index](README.md).

## Web app layers and state

- **Kind:** Implementation
- **Question:** Which layers does a page use to reach the API, and where does each kind of state live?
- **Code:** [app/router.tsx](../../apps/web/src/app/router.tsx), [app/query-client.ts](../../apps/web/src/app/query-client.ts), [lib/api-client.ts](../../apps/web/src/lib/api-client.ts), [pet-shortlist-store.ts](../../apps/web/src/features/pets/stores/pet-shortlist-store.ts), [pet-list-params.ts](../../apps/web/src/features/pets/utils/pet-list-params.ts)
- **Rules:** [architecture.md §2a](../architecture.md#2a-frontend)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: Web app layers and state
  accDescr: The router picks a page. The page reads URL state and the comparison store, and fetches API data through TanStack Query, the feature API functions and the axios client. The query client sets the error and retry policy. Pages and API functions use the shared models library.

  router["app/router.tsx<br/>URL to page"]
  page["Pages and components<br/>features/*/pages"]
  url["URL search params<br/>list filters, /compare?ids"]
  store["usePetShortlistStore<br/>Zustand, picked pet ids"]
  tq["TanStack Query<br/>useQuery, useMutation"]
  qc["app/query-client.ts<br/>retries, global toast"]
  fn["features/*/api<br/>one function per endpoint"]
  http["lib/api-client.ts<br/>axios, ApiError"]
  api(["Express API<br/>/api/*"])
  models["@pet-adoption/models<br/>types, state machines"]

  router --> page --> tq --> fn --> http --> api
  page <-. "useSearchParams" .-> url
  page <-. "selectors" .-> store
  qc -. "policy" .-> tq
  page -. "which actions to show" .-> models
  fn -. "request and response types" .-> models
```

- **API data lives only in TanStack Query.** State that should survive Back, reloads and shared links (list filters, the comparison page's pets) lives in the URL. The comparison shortlist, temporary UI state shared across pages, is the only Zustand store; it holds pet ids, never pet data. Everything else is component state; there is no React Context.
- **Every failure becomes an `ApiError`** in `lib/api-client.ts`. `app/query-client.ts` retries only network and 5xx errors, shows a toast for mutation and background-refetch errors, and treats `UNAUTHENTICATED` as signed out.

## Saving the pet edit form

- **Kind:** Implementation
- **Question:** What happens between pressing Save on a form and the result on screen?
- **Code:** [pet-form-page.tsx](../../apps/web/src/features/pets/pages/pet-form-page.tsx), [use-form-validation.ts](../../apps/web/src/lib/use-form-validation.ts), [features/pets/api](../../apps/web/src/features/pets/api)
- **Rules:** [architecture.md §2a](../architecture.md#2a-frontend), [design-system.md "Form validation and errors"](../design-system.md)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Saving the pet edit form
  accDescr: The form validates on the client first. A valid form is sent with a mutation. On success the photo changes follow, the pet queries are refreshed and the user is taken to the pet page. An API error is shown inline in the form.

  autonumber
  actor User
  participant Page as PetFormPage
  participant V as useFormValidation
  participant M as useMutation
  participant Fn as features/pets/api
  participant API as Express API

  User->>Page: submit
  Page->>V: validateForSubmit()
  alt invalid
    V-->>User: field errors, first one focused,<br/>no request
  else valid
    Page->>M: mutate({ input, images })
    M->>Fn: updatePet(id, input)
    Fn->>API: PUT /api/pets/:id
    alt saved
      M->>Fn: photo steps: delete removed,<br/>upload new, set main
      M->>M: invalidate<br/>petQueryKeys.all
      M-->>User: success or photo-failure toast,<br/>go to /pets/:id
    else 4xx or 5xx { code, details? }
      Fn-->>M: throws ApiError
      M-->>Page: mutation.error<br/>(no global toast)
      Page-->>User: inline message,<br/>server field errors
    end
  end
```

- **A photo step failing doesn't undo the saved details:** the pet is saved, the form reports the photo failure in a toast and still opens the pet page. The photo requests themselves are in [photos.md](photos.md).
- **`PET_ADOPTED`** (the pet was adopted after the form opened) refreshes the pet, which replaces the form with the read-only message.

## API middleware chain

- **Kind:** Implementation
- **Question:** Which steps does every request pass before it reaches a feature router?
- **Code:** [app.ts](../../apps/api/src/app.ts), [core/middleware](../../apps/api/src/core/middleware), [error-handler.ts](../../apps/api/src/core/middleware/error-handler.ts)
- **Rules:** [architecture.md §2b](../architecture.md#2b-api-middleware-pipeline)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
flowchart TB
  accTitle: API middleware chain
  accDescr: Every request passes the request logger, the proxy secret check, security headers, CORS, the trusted origin check, the per-IP write limit, the JSON body parser and the session middleware, in that order, before the health routes and the feature routers. Unmatched API paths get a 404. Any step can pass an error to the error handler.

  req(["HTTP request"])
  log["requestLogger<br/>request id, one log line"]
  proxy["requireProxySecret<br/>only with PROXY_SECRET: 403 PROXY_REQUIRED"]
  files["/uploads static files<br/>local storage only"]
  headers["helmet security headers"]
  cors["cors<br/>CORS_ORIGIN, credentials"]
  origin["requireTrustedOrigin<br/>foreign Origin on a change: 403"]
  ipLimit["writeIpRateLimit<br/>changes outside /api/auth: 429"]
  json["express.json<br/>400 INVALID_JSON, 413, 415"]
  session["sessionMiddleware<br/>req.session from the sid cookie"]
  routers["/api/health, /api/ready,<br/>feature routers"]
  notFound["404 ROUTE_NOT_FOUND"]
  errors["errorHandler<br/>{ code, details? }"]

  req --> log --> proxy --> headers --> cors --> origin --> ipLimit --> json --> session --> routers
  proxy -- "/uploads/*" --> files
  routers -- "no route matched" --> notFound
  notFound --> errors
  routers -. "next(error) from any step" .-> errors
```

- **Any step can fail:** each one passes its error to `errorHandler` with `next(error)`, which answers `{ code, details? }` and logs only unexpected 500s. One dashed arrow stands for all of them.
- **What happens inside a router** is in the next section.

## Guards on a route

- **Kind:** Implementation
- **Question:** Which checks run inside a feature route, and in what order?
- **Code:** [require-auth.ts](../../apps/api/src/features/auth/require-auth.ts) (`requireAuth`, `requireAdmin`, `requireVerifiedEmail`), [rate-limit.ts](../../apps/api/src/core/middleware/rate-limit.ts), [validate.ts](../../apps/api/src/core/middleware/validate.ts), the `*.routes.ts` file of each feature
- **Rules:** [architecture.md §2b](../architecture.md#2b-api-middleware-pipeline), [§3c](../architecture.md#3c-roles-and-authorization)
- **Checked:** 2026-12-10, `bcdcc56`

```mermaid
flowchart TB
  accTitle: Guards on a route
  accDescr: A protected route runs requireAuth, then a per-user rate limit, then requireVerifiedEmail where the route needs it, then body validation, then the controller, service and model. Each guard can answer with an error.

  auth["requireAuth<br/>401 UNAUTHENTICATED,<br/>403 ACCOUNT_SUSPENDED"]
  limit["per-user rate limit<br/>429 RATE_LIMITED"]
  verified["requireVerifiedEmail<br/>403 EMAIL_NOT_VERIFIED"]
  validate["validateBody(zod)<br/>400 VALIDATION_FAILED"]
  controller["controller<br/>ids, status code"]
  service["service<br/>rules, scoped queries,<br/>transactions"]
  db[("MongoDB")]

  auth --> limit --> verified --> validate --> controller --> service --> db
```

Not every route has every guard. The table shows which ones each route group uses; a dash means the step isn't there.

| Route                                                                                                  | `requireAuth`                                                                    | Rate limit (from `rate-limit.ts`)                        | `requireVerifiedEmail` | `validateBody`                               |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------- | -------------------------------------------- |
| `POST /api/auth/register`                                                                              | –                                                                                | `authIpRateLimit`, `registrationDailyRateLimit` (per IP) | –                      | yes                                          |
| `POST /api/auth/login`                                                                                 | –                                                                                | `authIpRateLimit`, `loginRateLimit` (per IP and email)   | –                      | yes                                          |
| `POST /api/auth/email-verification/confirm`                                                            | –                                                                                | `confirmEmailRateLimit` (per IP)                         | –                      | yes                                          |
| `POST /api/auth/email-verification/resend`                                                             | yes                                                                              | `verificationResendRateLimit`                            | –                      | –                                            |
| `GET /api/auth/me`, `POST /api/auth/logout`                                                            | –                                                                                | –                                                        | –                      | –                                            |
| `GET /api/pets`, `GET /api/pets/:id`                                                                   | – (public)                                                                       | –                                                        | –                      | – (query parsed in the controller)           |
| `GET /api/pets/mine`                                                                                   | yes                                                                              | –                                                        | –                      | –                                            |
| `POST /api/pets`                                                                                       | yes                                                                              | `petCreateRateLimit`                                     | **yes**                | yes                                          |
| `PUT /api/pets/:id`                                                                                    | yes                                                                              | `otherWriteRateLimit`                                    | –                      | yes                                          |
| `DELETE /api/pets/:id`, photo deletes, `POST …/images/:imageId/main`                                   | yes                                                                              | `otherWriteRateLimit`                                    | –                      | –                                            |
| `POST /api/pets/:id/images`, `PUT /api/pets/:id/image`                                                 | yes                                                                              | `photoUploadRateLimit`                                   | –                      | – (multipart, see [photos.md](photos.md))    |
| `POST /api/pets/:petId/applications`                                                                   | yes                                                                              | `applicationSubmitRateLimit`                             | **yes**                | yes                                          |
| `POST /api/applications/:id/accept`, `…/withdraw`                                                      | yes                                                                              | `otherWriteRateLimit`                                    | –                      | –                                            |
| `POST /api/applications/:id/reject`                                                                    | yes                                                                              | `otherWriteRateLimit`                                    | –                      | yes (`{ reason }`)                           |
| `POST /api/applications/:id/rating`                                                                    | yes                                                                              | `otherWriteRateLimit`                                    | **yes**                | yes                                          |
| `POST /api/pets/:petId/conversations`, `POST /api/conversations/:id/messages`                          | yes                                                                              | `messageSendRateLimit`                                   | **yes**                | yes                                          |
| `POST /api/users/:id/reports`, `POST /api/pets/:id/reports`                                            | yes                                                                              | `reportSubmitRateLimit`                                  | **yes**                | yes                                          |
| `POST /api/notifications/:id/read`, `…/read-all`                                                       | yes                                                                              | `otherWriteRateLimit`                                    | –                      | –                                            |
| Other `GET` routes under `/api/applications`, `/api/conversations`, `/api/notifications`, `/api/users` | yes                                                                              | –                                                        | –                      | –                                            |
| Everything under `/api/admin`                                                                          | `requireAdmin` (includes `requireAuth`, then role `admin`: 403 `ADMIN_REQUIRED`) | `adminReadRateLimit`, `adminWriteRateLimit` (per admin)  | –                      | role change, suspend, hide, report decisions |

- **Ownership and participation** aren't guards: services scope their queries to the session user (`{ _id, owner }`, conversation participants, application parties), so a foreign id behaves like a missing one or gets 403. See [auth.md "Who can do what"](auth.md#who-can-do-what).
- **`require-verified-email.spec.ts`** classifies every write route as restricted or open, so a new route has to be added there.
