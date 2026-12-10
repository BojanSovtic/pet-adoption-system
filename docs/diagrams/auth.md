# Sign-in, sessions and permissions

How users sign in, how the API knows who they are, how an email address gets confirmed, and who may do what. The rules are in [architecture.md §3](../architecture.md#3-authentication-flow) and [requirements.md "Accounts and sign-in"](../requirements.md#accounts-and-sign-in).

Back to the [diagram index](README.md).

## Signing in

- **Kind:** Implementation
- **Question:** What happens when a user signs in, and where do they land afterwards?
- **Code:** [login-page.tsx](../../apps/web/src/features/auth/pages/login-page.tsx), [auth.routes.ts](../../apps/api/src/features/auth/auth.routes.ts), [auth.controller.ts](../../apps/api/src/features/auth/auth.controller.ts), [auth.service.ts](../../apps/api/src/features/auth/auth.service.ts), [session.ts](../../apps/api/src/features/auth/session.ts)
- **Rules:** [architecture.md §3a](../architecture.md#3a-register--login), [requirements.md "Accounts and sign-in"](../requirements.md#accounts-and-sign-in)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Signing in
  accDescr: The login page posts the email and password. Rate limiters run first. The auth service checks the password, then whether the account is suspended. On success a new session is started, the cookie is set, and the web app stores the user and returns to the page the user came from, or to the pet list.

  autonumber
  participant B as LoginPage
  participant RL as Rate limiters
  participant C as auth.controller
  participant S as auth.service
  participant SS as session.ts
  participant DB as MongoDB

  B->>RL: POST /api/auth/login<br/>{ email, password }
  alt over the per-IP or per-account limit
    RL-->>B: 429 RATE_LIMITED
  else allowed
    RL->>C: validateBody
    C->>S: authenticateWithPassword
    S->>DB: find the user by email
    S->>S: argon2.verify<br/>(dummy hash if no user)
    alt wrong email or password
      S-->>B: 401 INVALID_CREDENTIALS
    else suspended, after a correct password
      S-->>B: 403 ACCOUNT_SUSPENDED
    else valid
      C->>SS: startUserSession
      SS->>DB: new session id,<br/>old session deleted
      SS-->>B: 200 user + Set-Cookie sid
      B->>B: setCurrentUser, then go to<br/>state.from or /pets
    end
  end
```

- **Where the user lands:** `state.from`, set by the page that sent them to sign in, if it is a path inside the app; otherwise `/pets`. Paths starting with `//` or containing a backslash are refused, so the redirect can't leave the site.
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Secure` in production, 7 days. A new session id on every sign-in prevents session fixation.
- **Registration** (`POST /api/auth/register`) also starts a session; it is the first step of [confirming an email address](#confirming-an-email-address).

## Checking the session and signing out

- **Kind:** Implementation
- **Question:** How does the web app learn who is signed in, and what does signing out remove?
- **Code:** [auth.controller.ts](../../apps/api/src/features/auth/auth.controller.ts), [session.ts](../../apps/api/src/features/auth/session.ts), [set-current-user.ts](../../apps/web/src/features/auth/utils/set-current-user.ts)
- **Rules:** [architecture.md §3b](../architecture.md#3b-who-am-i--logout)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Checking the session and signing out
  accDescr: The web app asks the API who is signed in. Without a session, or when the user was deleted or suspended, the answer is 401 and any session is ended. Otherwise the API returns the public user. Signing out deletes the session and clears the web app's per-user caches.

  autonumber
  participant UI as useCurrentUser<br/>UserMenu
  participant MW as sessionMiddleware
  participant C as auth.controller
  participant DB as MongoDB

  UI->>MW: GET /api/auth/me (sid cookie)
  MW->>DB: load the session
  MW->>C: req.session.userId, or none
  alt no session
    C-->>UI: 401 UNAUTHENTICATED (signed out)
  else session found
    C->>DB: find the user
    alt user deleted or suspended
      C->>DB: endUserSession: delete the session
      C-->>UI: 401 UNAUTHENTICATED, cookie cleared
    else user exists
      C-->>UI: 200 public user, including role
    end
  end

  UI->>C: POST /api/auth/logout
  C->>DB: endUserSession: delete the session
  C-->>UI: 204, cookie cleared
  UI->>UI: setCurrentUser(null): per-user caches removed
```

- **Every protected request** repeats the user lookup in `requireAuth` (role, suspension, confirmed email), so a role change or suspension applies on the user's next request without signing in again.

## Confirming an email address

- **Kind:** Implementation
- **Question:** How does the confirmation link work, and why can't an unconfirmed user post, apply or send messages?
- **Code:** [auth.controller.ts](../../apps/api/src/features/auth/auth.controller.ts), [email-verification.service.ts](../../apps/api/src/features/auth/email-verification.service.ts), [complete-email-verification.ts](../../apps/api/src/features/auth/complete-email-verification.ts), [require-auth.ts](../../apps/api/src/features/auth/require-auth.ts) (`requireVerifiedEmail`), [core/email](../../apps/api/src/core/email/index.ts), [verify-email-page.tsx](../../apps/web/src/features/auth/pages/verify-email-page.tsx)
- **Rules:** [architecture.md §3a "Email verification"](../architecture.md#3a-register--login), [requirements.md "Accounts and sign-in"](../requirements.md#accounts-and-sign-in)
- **Checked:** 2026-12-08, `9c72253`

```mermaid
sequenceDiagram
  accTitle: Confirming an email address
  accDescr: Registration creates the account and a session, stores a hashed token in a transaction and sends the link after the commit. Until the address is confirmed, the five restricted routes answer 403. The verify-email page sends the token from the link when the user clicks, and one transaction deletes the token and marks the address confirmed.

  autonumber
  actor U as User (browser)
  participant API as auth.controller
  participant EV as email-verification.service
  participant DB as MongoDB
  participant E as Email sender

  U->>API: POST /api/auth/register
  API->>DB: create the user (unconfirmed),<br/>start a session
  API->>EV: sendRegistrationVerificationEmail
  rect rgba(128, 128, 128, 0.12)
    Note over EV,DB: one transaction
    EV->>DB: lock the unconfirmed user
    EV->>DB: replace the token hash<br/>(valid 24 hours)
  end
  EV->>E: after the commit: link<br/>/verify-email#token=...
  Note over EV,E: a failed send is logged,<br/>registration still succeeds
  API-->>U: 201 user, signed in

  U->>API: POST /api/pets, apply,<br/>message or rate
  API-->>U: 403 EMAIL_NOT_VERIFIED

  U->>U: VerifyEmailPage reads<br/>the token from the link
  U->>EV: click Confirm: POST<br/>/email-verification/confirm
  rect rgba(128, 128, 128, 0.12)
    Note over EV,DB: one transaction
    EV->>DB: delete the token<br/>if not expired
    alt no such token
      EV-->>U: 400 VERIFICATION_TOKEN_EXPIRED<br/>or VERIFICATION_TOKEN_INVALID
    else deleted
      EV->>DB: set emailVerifiedAt,<br/>delete other tokens
      EV-->>U: 204, the page refetches<br/>/api/auth/me
    end
  end
```

- **The token is never stored or logged.** MongoDB holds only its SHA-256 hash; the token travels in the URL fragment, which browsers don't send to servers. The page removes it from the address bar and sends it only on a click, so a mail scanner can't confirm an address.
- **Single use:** deleting the token is the confirmation, so of two simultaneous requests one gets 204 and the other 400.
- **Resending** (`POST /api/auth/email-verification/resend`, signed in) issues a new token the same way; it answers 409 `EMAIL_ALREADY_VERIFIED` or, if sending fails, 503 `EMAIL_DELIVERY_FAILED`.
- **Restricted routes:** `requireVerifiedEmail` runs after `requireAuth` and the rate limit on exactly seven routes: new pet, apply, start a conversation, reply, rate, and report a member or a listing (see [request-lifecycle.md "Guards on a route"](request-lifecycle.md#guards-on-a-route)). Admins aren't exempt.
- **Operator path:** `pnpm users:verify <email> --yes` confirms an account without the email, in one transaction with an audit entry.

## Who can do what

- **Kind:** Implementation (a table: it is a permission matrix, which reads better than a diagram)
- **Question:** What may a visitor, an unconfirmed user, a confirmed user and an admin do?
- **Code:** [require-auth.ts](../../apps/api/src/features/auth/require-auth.ts), the services that scope queries to the session user (`pet.service.ts`, `application.service.ts`, `conversation.service.ts`, `rating.service.ts`, `report.service.ts`, `notification.service.ts`)
- **Rules:** [requirements.md "User roles"](../requirements.md#user-roles), [architecture.md §3c](../architecture.md#3c-roles-and-authorization)
- **Checked:** 2026-12-10, `bcdcc56`

"Confirmed" means signed in with a confirmed email address. Being a pet's owner, an application's party or a conversation's participant is a relation to that record, not a role.

| Action                                              | Signed out | Signed in, email not confirmed | Signed in, email confirmed | Only when                                                                                                      |
| --------------------------------------------------- | ---------- | ------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Browse pets and view a pet                          | yes        | yes                            | yes                        | Hidden pets: only their owner and admins                                                                       |
| Post a pet                                          | –          | no (403 `EMAIL_NOT_VERIFIED`)  | yes                        |                                                                                                                |
| Edit, delete, manage photos                         | –          | yes                            | yes                        | Own pet, not adopted; delete also needs no pending or accepted application                                     |
| Apply for a pet                                     | –          | no                             | yes                        | Not own pet, not hidden, not adopted; no earlier application by them for that pet unless it was withdrawn      |
| Withdraw an application                             | –          | yes                            | yes                        | Their own application, still pending                                                                           |
| Accept or reject an application                     | –          | yes                            | yes                        | Owner of the pet, application pending; accept refused if the applicant is suspended                            |
| Start a conversation, reply                         | –          | no                             | yes                        | Not own pet; replies only as a participant; at most 5 unanswered messages                                      |
| Read own conversations, notifications, applications | –          | yes                            | yes                        | Only their own (others get 404)                                                                                |
| View profiles and received ratings                  | –          | yes                            | yes                        |                                                                                                                |
| Rate the other party                                | –          | no                             | yes                        | Party to an accepted application, once per application                                                         |
| Report a member or a listing                        | –          | no                             | yes                        | Not themselves or their own listings; one open report per target; hidden listings: only their owner and admins |
| Admin area (`/api/admin`)                           | –          | admins only                    | admins only                | Role `admin`; admins have no shortcut around ownership or the state machines                                   |

- **Suspended accounts** can't use anything that needs a session: `requireAuth` ends the session and answers 403 `ACCOUNT_SUSPENDED`. Browsing stays public.
- **The web app only hides what the API would refuse;** the API decides.
