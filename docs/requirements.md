# Requirements

What the Pet Adoption System does, from a user's point of view. This describes the current implementation (reviewed against the code on 2026-11-16). For how it is built, see [architecture.md](architecture.md); for status, see [progress.md](progress.md).

## Purpose

People post pets that need a new home. Other people browse those pets and apply to adopt one. The person who posted the pet reviews the applications and accepts one.

## User roles

Every account has one of two **roles**: `user` (every new account) or `admin`. Beyond that, what a person may do depends on the situation:

- **Visitor** (not signed in): can browse and search pets and view pet details.
- **Signed-in user:** can post pets, apply to adopt pets posted by others, message a pet's owner about the pet, view other members' public profiles, and report a member or a listing to the admins.
- **Pet owner:** the signed-in user who posted a pet. Only they can edit or delete it and review its applications. This is per pet, not a role.
- **Applicant:** a signed-in user who applied for a pet. Only they can withdraw their application.
- **Admin:** everything a signed-in user can do, plus the administration area (see below). Being an admin gives **no** extra rights over other people's pets or applications.

The same user can be an owner of some pets and an applicant for others.

## Administration

- **Becoming an admin:** registration always creates an ordinary user; any `role` sent with it is ignored. The first admin is made by an operator with access to the server, after the person has registered: `pnpm admin:grant <email> --yes` (`pnpm admin:revoke` takes it away). Admins can then make other users admins in the app.
- **Role rules:** only admins can change roles; nobody can change their own role; the last admin can't lose the role; a suspended user can't be made an admin. A role change applies to the person's next request, without signing in again.
- **Suspending a user:** admins can suspend and reinstate accounts, with an optional reason.
  - A suspended user can't sign in. The message explains it, but only after the correct password.
  - Their open sessions end on their next action; browsing pets stays possible like for any visitor.
  - Nothing is deleted: their pets stay listed (unless an admin hides them) and their applications stay pending. A pet owner can reject a suspended applicant's application but not accept it.
  - Admins can't be suspended (remove the admin role first), and nobody can suspend themselves.
- **Hiding a listing:** admins can hide a pet and restore it, with an optional reason.
  - A hidden pet disappears from the pet list and its page for everyone except its owner and admins. The owner sees a notice and can't unhide it.
  - It accepts no new applications. Existing applications are unaffected, and the owner can still decide them.
- **Audit log:** every change (roles, suspensions, hidden listings, report decisions), every change attempt the rules refused, and every view of the lists with people's names and emails is recorded: who, what, whom, when, app or command line, the outcome and the reason given.
  - The search text and the listed data are not recorded. A report decision records the report's id and the member or listing it is about, never the report's details or the admin's note.
  - Admins can read the log in the app; nobody can change or delete entries through the app.
  - `pnpm audit:verify` checks that nobody changed it in the database.
- **Limits:** each admin can make 300 requests to the admin area and 30 changes per 15 minutes; beyond that the server answers "too many attempts" until the window passes.
- **The administration area** (`/admin`, only for admins; others see "Admins only", and the server refuses them too):
  - **Overview:** numbers of users, admins and suspended users, pets by status and hidden, applications by status, open reports (linked to the Reports page), and the latest admin changes.
  - **Users:** searchable by name or email, filterable by role and by active/suspended, 20 per page. Shows each user's role, suspension, join date, number of pets and applications; a pet count above 0 opens that user's pets in the admin pet list. Admins give or remove admin access and suspend or reinstate users after a confirmation.
  - **Pets:** every pet with its owner, filterable by status, by visible/hidden and by one owner (shown as a removable chip, kept in the page address; an owner without pets shows "no pets match"). The owner's name opens the user list searched by their email. Hide and restore after a confirmation.
  - **Applications:** every application with its pet, applicant and owner, filterable by status. Read-only, and the application message is not shown. Adoption decisions stay with the pet's owner.
  - **Reports:** members' reports (see [Reports](#reports)), open ones by default, filterable by status (open, resolved, dismissed) and by type (members, listings), newest first, 20 per page. Each shows the type, status and reason, the reported member (or the listing and its owner), who reported it (names and emails, linked to the user list), the date and the details; a decided report also shows who decided it, when, and the note.
    - Open reports can be **resolved** (the report was valid and has been dealt with) or **dismissed** (nothing needs to be done) after a confirmation, with an optional internal note (up to 500 characters, only admins see it). Both are final; decided reports offer no actions.
    - Deciding a report changes nothing else: suspending a member or hiding a listing stays a separate action.
    - An admin can't decide a report about themselves or their own listing (`CANNOT_REVIEW_OWN_REPORT`); the report says that another admin has to. If another admin decided it meanwhile, the page says so and refreshes.
  - **Audit log:** all entries, newest first, filterable by action.

## Accounts and sign-in

- Users register with a name, an email address and a password (8–128 characters).
- Each email address can be registered only once. Email addresses are not case-sensitive.
- Registering signs the user in straight away.
- Registering also sends an email with a confirmation link. The link works once, for 24 hours. If the email can't be sent, the registration still succeeds. The link opens a page where the user confirms with a button. Signed-in users can request a new link, which replaces the previous one. Accounts created before this existed count as confirmed.
- Unconfirmed users see a notice on every page that says what they can't do yet and lets them request a new link. A form whose action is refused for this reason says so, keeps what was typed and offers the same.
- An operator with access to the server can confirm the address of one account with `pnpm users:verify <email> --yes`, for accounts that can't receive the email (such as demo accounts). It is recorded in the audit log.
- Until they confirm their email address, users can't post a new pet, apply for a pet, send messages (neither start a conversation nor reply), or report a member or a listing. This includes admins. Everything else stays available: browsing, profiles, reading their applications and conversations, deciding on or withdrawing applications, and managing the pets they already posted.
- Users sign in with email and password and stay signed in for 7 days, or until they sign out.
- Repeated sign-in attempts are slowed down: too many attempts in a short time are temporarily refused.
- Pages that need an account (posting a pet, editing a pet, My pets, the applications page, messages, member profiles) send visitors to the sign-in page and return them afterwards.

## Browsing and searching pets

- Anyone can see the list of pets and each pet's details, without an account.
- Each pet has a name, species (dog, cat, rabbit, bird, rodent or other), age in whole years (0 to 100; the limit only catches typos, since some birds and tortoises live for decades), a description, a location, handover options, optional photos and an adoption status.
- The location is a country and a locality:
  - the country is chosen from every ISO 3166-1 country plus Kosovo (XK), named in the interface language (Serbian in the Latin script), with none preselected;
  - the locality is typed by the owner: a town, village or neighbourhood, 2–80 characters with at least one letter, stored and shown as written (outer spaces removed, inner runs of spaces collapsed). The hint asks for no street address and suggests adding the municipality to a common place name ("Kovilj, Novi Sad"). Text with a digit or a street word ("ulica", "street", …) shows a warning, but can still be saved. Suggestions from existing listings in the chosen country appear while typing; any text is accepted.
  - There are no maps, coordinates or geocoding, and the site doesn't check that the place exists. Places with the same name in one country can't be told apart unless the owner adds the municipality.
- Each pet has one or more handover options, none preselected:
  - **pickup:** the adopter collects the pet in the listed locality, at a safe meeting place they agree on;
  - **meet:** owner and adopter meet at a public place nearby;
  - **delivery:** the owner brings the pet to the adopter's area, to a public meeting place. It is only shown on the card and the pet page, and never makes the pet match another locality in the filters.
  - The form and the pet page say to agree on the time and a public meeting place in messages, and never to share a home address. Handover is never at someone's home, and there are no public pickup instructions.
- Country, locality and at least one handover option are required when posting or editing a pet (the API refuses a listing without them). Pets posted before they existed have none: their cards and pages leave them out, they never match the country or locality filter, and the owner must fill them in the next time they edit the pet.
- Pets also have profile facts that help adopters judge whether a pet suits their home. Each one may be left as "not sure" (unknown), and pets posted before these facts existed show them as unknown:
  - sex (male, female or unknown) and an optional breed or type (free text, up to 60 characters);
  - whether the pet gets along with children, dogs and cats (yes, no or unknown, for each);
  - how long it is comfortable being left alone (up to about 2 hours, up to about 5 hours, a full working day, or unknown).
- Pet cards show the sex, the confirmed "good with" answers, the locality and country ("Beograd, Serbia"), "Can bring to you" when the owner offers delivery, and the date the pet was listed. The pet page shows all profile facts, the place, the country, the handover options with the meeting-place reminder, and the listing date.
- The list can be:
  - searched by pet name,
  - filtered by species, by status, by country (only countries with visible listings are offered; a country from a shared link stays selected even without listings) and, once a country is chosen, by locality. The locality filter takes any typed text, with suggestions from existing listings, and matches the whole place name regardless of case, Latin diacritics, Serbian Cyrillic or Latin script, spacing and punctuation: "Чачак", "Čačak" and "cacak" find the same pets, while "Novi" doesn't find "Novi Sad". Removing or changing the country clears the locality. Pets without a location never match,
  - under **More filters** (collapsed unless the address already uses them): filtered by sex, by "gets along with" children, dogs and/or cats, by an age range (minimum and/or maximum, in whole years) and by how long the pet can stay home alone (at least about 2 hours, about 5 hours, or a full working day),
  - sorted by listing date (newest or oldest first, newest is the default), by name (A–Z or Z–A) or by age (youngest or oldest first); pets with the same name or age show the newest listing first,
  - paged, 12 pets per page. Moving to another page starts at the top of the results.
- All filters combine: a pet must match every one. Ticking several "gets along with" options shows only pets that get along with **all** of them, and only a confirmed "yes" counts ("no" and "not sure" don't match). The alone-time filter means "at least this long". Pets without an answer (unknown) never match a profile-fact filter.
- The active search and filters are shown as removable chips above the results, with **Clear all** when there are two or more; clearing keeps the sort order. Any change to the search, filters or sort returns to the first page.
- The current search, filters, sort and page are part of the page address, so the Back button and shared links keep them.
- **Comparing pets:** anyone, signed in or not, can pick up to 3 pets to compare with **Add to compare** on the pet list's cards and on a pet's page. It isn't offered on one's own pets, on hidden pets, on My pets or on profiles. When 3 are picked, the other pets' buttons say the list is full and the shortlist says to remove one first.
  - While at least one pet is picked, a bar at the bottom of every page except the comparison page lists them (name, remove button), with the count, **Clear** and **Compare**.
  - The shortlist exists only in the open tab's memory: a reload, another tab, signing in, signing out or registering empties it. Nothing is stored in the browser or on the server.
  - **Compare** opens the comparison page, which shows the pets side by side: photo, name, status, species, age, sex, whether they get along with children, dogs and cats, and time alone. Which pets it shows is part of the page address, so a shared or reloaded link works even with an empty shortlist; invalid and repeated pets in the address are ignored and only the first 3 count.
  - Pets that were deleted, or that the viewer isn't allowed to see (hidden listings), appear only as "no longer available", with a button that removes them. Removing a pet on the comparison page removes it from the address and from the shortlist.

## Posting and managing pets

- Any signed-in user can post a pet. They become its owner.
- Only the owner can edit a pet's details or delete it. Other users do not see the Edit and Delete buttons, and the server refuses such changes anyway.
- **Adopted pets are read-only.** Once an application is accepted, nobody can change the pet's details or photos: the listing stays as the adopter and the other applicants saw it. Available and pending pets can still be edited. The owner sees Edit disabled with the reason (on My pets and the pet page), the edit page shows the reason instead of the form (also for a direct link), and the server refuses the change ("this pet has been adopted", `PET_ADOPTED`), including a save from a form opened before the adoption. There is no admin exception: admins don't edit pets, but can still hide an adopted listing.
- The owner can add up to 5 photos per pet (JPEG, PNG or WebP, up to 5 MB each) and remove them one by one. The first photo is the main photo shown on the pet cards, and the owner can choose another photo as the main one; the pet page shows all photos as a gallery.
- **My pets** (`/my-pets`) lists every pet the signed-in user owns, newest first, 12 per page, including adopted pets and pets hidden by admins (with a notice). The server picks the pets by the signed-in account; nothing in the address or request can show someone else's pets. Each pet shows its status, an Edit button and Delete (with the usual confirmation; the user stays on the page). Delete is disabled, with the reason shown, for pending pets (applications waiting) and adopted pets (an application was accepted; Edit is disabled too), here and on the pet page alike; the server refuses those deletions anyway. With no pets, the page invites the user to add their first one.
  - **Search, status and sort** work like the public list: a name search (part of the name, ignoring case and outer spaces; sent after a short pause in typing), a status filter (All statuses, Available, Pending, Adopted) and a sort by listing date (newest or oldest first, default newest) or name (A–Z, Z–A). They combine, are kept in the address (so a reload, a shared link or Back from a pet restores them), and any change goes back to page 1; paging keeps them. Active search and status show as removable chips (with "Clear all" for both), and clearing keeps the sort. When nothing matches, the page says so and offers Clear filters; the search controls are hidden for someone without any pets.
- **Add a pet** is in the account menu, on My pets and on the pet list, and only signed-in users see it (visitors don't; the form still sends them to sign in). It opens the one pet form; after saving, the user lands on the new pet's page.
- Users cannot set a pet's adoption status by hand; it changes automatically with its applications (see below).
- A pet cannot be deleted while it has a pending or accepted application. Deleting a pet also deletes its rejected and withdrawn applications, its conversations (with all their messages) and the reports about it.

## Adoption applications

### Applying

- A signed-in user applies from the pet's detail page with a short message (up to 2,000 characters). Above the submit button, the form says that the pet's owner will see the applicant's name, email address and message, and that admins can see applications too.
- Users cannot apply for their own pet or for a pet that is already adopted.
- A user can have only one active application per pet. After a rejection they cannot apply again for that pet; after withdrawing, they can.

### Reviewing and deciding

- The **Applications** page shows two lists:
  - **Applications for my pets:** the owner sees each applicant's name, email and message, and can accept or reject pending applications. A notice shows how many applications await a decision, with a filter to show only those (part of the page address).
  - **My applications:** the applicant sees the status of each application and can withdraw pending ones. A rejected application shows the owner's explanation, here and on the pet's page.
- **Pending applications indicator:** while applications for the user's pets are pending, the account menu button and its "Applications" link show their number. It is counted from the applications themselves and refreshes after every decision and when the window regains focus (no push or real-time updates).
- **Rejection reason:** rejecting requires a reason for the applicant: 1 to 1,000 characters after trimming, so only spaces don't count. It is saved with the application, can't be changed afterwards, and only the applicant and the pet owner can see it. Applications rejected automatically (another application was accepted) or before reasons were required have none; the applicant is told that no explanation was recorded.
- Both lists show the newest applications first, 10 per page, and each list pages on its own. The page numbers are part of the page address.
- Only the pet owner can accept or reject. Only the applicant can withdraw.
- Applications are private: only the applicant and the pet owner can see an application.
- Owners see applicants' email addresses so they can get in touch. The applicant never sees the owner's email address; they can see the owner's name and message them in the app (see [Messaging](#messaging)).

### Application statuses

| Status    | Meaning                                                                             |
| --------- | ----------------------------------------------------------------------------------- |
| Pending   | Waiting for the owner's decision.                                                   |
| Accepted  | The owner chose this applicant. Final.                                              |
| Rejected  | The owner declined it, or another application for the same pet was accepted. Final. |
| Withdrawn | The applicant cancelled it. Final.                                                  |

- Only pending applications can change. Accepted, rejected and withdrawn applications are final.
- Accepting one application automatically rejects all other pending applications for that pet.

### Pet adoption status

| Status    | When                                                |
| --------- | --------------------------------------------------- |
| Available | No pending applications. New pets start here.       |
| Pending   | At least one application is waiting for a decision. |
| Adopted   | An application was accepted. Final.                 |

- A pet goes back to **Available** when its last pending application is rejected or withdrawn.
- Only one application can ever be accepted for a pet, even if two decisions happen at the same moment.

## Public profiles

- Every member has a public profile at `/users/<id>`, visible to signed-in users only (visitors are sent to sign in, and the server refuses them).
- It shows only the member's **name**, the date they joined, their **rating summary** and **ratings** (see [Ratings](#ratings)), and their **listed pets**: pets that are not adopted and not hidden by an admin (available and pending ones), newest first, 12 per page. Adopted, hidden and deleted pets never appear.
- It never shows the email address, role, suspension or any other account data, and the server doesn't send them. Members can't add more information (there are no editable profile fields), and nobody can change another member's profile: the server has no route for it.
- The pet page links to the owner's profile; conversations link to the other person's profile. On their own profile, members see a note that this is what others see.

## Ratings

Members build trust by rating each other after an adoption. A rating describes the person's conduct in the adoption process; acceptance doesn't prove that the animal was handed over, and the app doesn't track a handover.

- **Who can rate whom:** only the two parties of an **accepted** application: the pet's owner rates the adopter, and the adopter rates the owner. Pending, rejected and withdrawn applications can't be rated (`RATING_NOT_ALLOWED`), and neither can a conversation on its own. Anyone else gets "not found" (the server doesn't reveal that the application exists). Rating becomes possible as soon as the application is accepted; there is no waiting period.
- **Once per adoption:** each party can rate the other once per accepted application (`ALREADY_RATED` after that, also for two submissions at the same moment). Two different adoptions between the same people are rated separately.
- **Content:** a whole score from 1 to 5 stars (required) and an optional plain-text comment of up to 500 characters (trimmed; only spaces count as no comment).
- **Final:** ratings can't be edited or deleted by anyone in the app, and nobody can reply to them. The form says so before sending, and asks not to include contact details or personal information.
- **Who rates is the signed-in user**, and whom they rate follows from the application; the request can't choose either. Rating needs a confirmed email address (it publishes text about another member). It counts towards the limit for "other changes" (see [Other behavior](#other-behavior)).
- **Where:** accepted applications on the **Applications** page offer **Rate the adopter** (in "Applications for my pets") or **Rate the owner** (in "My applications"), in a dialog with a 1–5 star choice (keyboard: arrow keys) and the comment. Afterwards the application says "You rated this adoption" instead. If the request fails, the dialog stays open with what was typed and the reason.
- **On profiles** (signed-in members only, like the profiles themselves): under the name, the average to one decimal and the number of ratings ("No ratings yet" without any). A **Ratings** section lists them newest first, 10 per page, each with the rater's name (linked to their profile), their side ("as owner" or "as adopter"), the stars, the comment and the date. It never shows which pet the adoption was about, the rater's email address or any other account data. Its page number is in the address, separately from the pet list's.
- **Suspended members** keep their ratings, given and received, and can still be rated by the other party of an accepted adoption.
- **Visible immediately:** a rating appears on the profile as soon as it is sent, so the other party may see it before rating back, and a retaliatory rating is possible. Accepted for this version; there is no delayed or mutual publication.
- **Inappropriate comments:** ratings can't be reported in the app ([Reports](#reports) cover members and listings). A member can ask the operator by email (the contact address in the privacy notice); the operator removes its comment, or the whole rating, by hand ([account-deletion.md](account-deletion.md), "Removing a single rating").
- **No notifications** are sent for ratings.

## Reports

Members can ask the admins to look at another member or a pet listing. A report only puts it in the admins' queue (see [Administration](#administration)): nothing is hidden, suspended or changed unless an admin does that separately.

- **Where:** **Report member** on another member's profile and **Report listing** on another member's pet page, for signed-in users only. Neither is offered on one's own profile or pets. A dialog asks for a reason and optional details, and says that the admins review every report and that the reported member (or the listing's owner) isn't notified.
- **Reasons:** spam, scam or fraud, inappropriate content, misleading information, or other; listings also have animal welfare concern. The details are plain text of up to 500 characters (trimmed) and are required for "Other".
- **Rules:** the reporter is always the signed-in user, and the member or listing comes from the page; the request can't choose either. Nobody can report themselves or their own listings (`CANNOT_REPORT_SELF`). A listing hidden by an admin can't be reported by other members (it is "not found" for them, as everywhere). Suspended members can be reported. Reporting needs a confirmed email address; otherwise the dialog keeps what was typed and offers a new confirmation link.
- **One open report per member and target:** a member can't report the same member or listing again while their earlier report is still open ("already reported", `ALREADY_REPORTED`, also for two submissions at the same moment). Once an admin has decided it, they can report again.
- **Private:** only admins see reports. Members can't see, change or withdraw reports, not even their own. Nobody is notified, before or after a decision.
- **Deletion:** deleting a pet deletes its reports, open or decided. Accounts can't be deleted in the app; the manual procedure also deletes the reports an account filed, the reports about it and the reports about its pets ([account-deletion.md](account-deletion.md)).

## Messaging

Text-only conversations between a pet's owner and someone interested in that pet, independent of adoption applications (anyone may ask questions before applying, and applicants can keep talking to the owner).

- **Contact section:** on another member's pet page, a signed-in user sees "Listed by" with the owner's name, a link to the owner's profile, and **Message the owner** (or **Continue conversation** if they already have one about this pet). Visitors and the owner don't see it.
- **One conversation per pet and person:** messaging the owner again about the same pet continues the same conversation. It belongs to the pet listing and the two participants.
- **Who can read and write:** only the two participants. Anyone else, including other signed-in users and admins, gets "not found" (the server doesn't reveal whether the conversation exists). The sender of each message is always the signed-in user; the app can't send on someone else's behalf.
- **Rules for starting one** (the same as for applications): not about one's own pet; not about a pet that is adopted (existing conversations continue), hidden by an admin or deleted. Pets without an owner can't be contacted.
- **Messages** are plain text, 1–2,000 characters after trimming spaces, and can't be edited or deleted. Each shows the sender ("You" or the other person's name) and the date and time.
- **The Messages page** (`/messages`, in the account menu) lists the user's conversations as owner and as interested person, with the most recent activity first, 10 per page; each shows the pet, the other person, the latest message and its time. A conversation page shows the newest 30 messages, older ones on request, and a reply form.
- Feedback: "Message sent." after sending; on failure the text stays in the form with the reason.
- **Unanswered-message limit:** at most 5 of a user's messages may wait for a reply at once, counted across all their conversations: in each conversation, the messages they sent after the other person's latest message. A reply from the other person frees that conversation's messages. Answering someone who wrote last is always allowed; past the limit, starting a conversation or writing again before a reply is refused (`UNANSWERED_MESSAGES_LIMIT`) with an explanation, and the text stays in the form. Messages of deleted conversations (deleted with their pet) no longer count.
- **Privacy:** conversations show names only, never email addresses or other account data.
- **Not included:** attachments, live updates (new messages appear on the next page load or when the window regains focus), read receipts, unread counts per conversation and typing indicators.
- Deleting a pet deletes its conversations; accounts can't be deleted.

## Notifications

In-app notifications about another member's action, shown from a bell in the header (signed-in users only). No email, push or live delivery.

- **Events:** a new message (to the other participant, never the sender); a new application (to the pet's owner); an application accepted (to the applicant); an application rejected, by the owner or automatically because another application was accepted (to the applicant). Withdrawing an application notifies nobody. A notification is only created when the action succeeds.
- **One per conversation:** while a message notification is unread, further messages in that conversation move it to the top instead of adding more. Replying in the conversation marks the replier's own notification for it read.
- **The bell** shows the number of unread notifications (99+ above 99). It opens a panel with the newest 20, unread ones marked with a dot and bold text, the time of each, and **Mark all as read** while any are unread; an empty state otherwise. On small screens the panel spans the header's width and scrolls inside. It works with mouse, touch and keyboard like the account menu (Escape returns focus to the bell).
- **Read state:** opening the panel marks nothing read. Following a notification marks only that one read and opens: the conversation (message), the applications page (new application), or the pet's page, which shows the applicant their application's status and the owner's reason (accepted or rejected). Those pages check access themselves, so a notification never shows more than the user may see.
- **Updates:** the list is fetched again when it is older than 30 seconds and the user navigates, opens the panel or returns to the window.
- **Privacy:** only the recipient can see or mark their notifications (others get "not found"); they show names only. Deleting a pet deletes its notifications.

## Other behavior

- **Account menu:** signed-in users open a menu from their name in the header with My pets, Add a pet, Applications, Messages, My profile, Admin (admins only) and Sign out. It works with mouse, touch and keyboard, closes on Escape (focus returns to the button), on a click outside, when focus leaves it, and after choosing an item. Visitors see Sign in and Register instead.
- The interface is available in English and Serbian. A language selector in the header switches it, and the browser remembers the choice. English is the default.
- **Privacy notice** at `/privacy` (English and Serbian), linked from the footer and from the registration form: who runs the site and how to contact them, what is stored and why, who can see what, the `sid` cookie and the `language` browser storage, the service providers, retention, and how to ask for a copy, a correction or deletion (by email, handled by hand: [account-deletion.md](account-deletion.md)). Its statements describe the implemented behaviour; change them together with it.
- **Public information pages** (English and Serbian, no sign-in needed), linked from the footer together with the privacy notice: **About** at `/about` (what the demo is, that it isn't a shelter or adoption service, how it works for owners and adopters), **Terms of use** at `/terms` (demo nature, account and content responsibilities, prohibited use, moderation, availability, no guarantees; not legally reviewed; the registration form says that creating an account means agreeing to them and links to them, with no checkbox and nothing stored) and **Contact** at `/contact` (in-app reports for listings and members, GitHub issues for bugs, the privacy contact email for privacy requests and everything else).
- The server sends error codes, not text; the app turns them into translated messages.
- **Rate limits** (per account; refused with "too many requests", `RATE_LIMITED`, and a `Retry-After` time): adoption applications 10 per 10 minutes and 30 per day; new pets 10 per 10 minutes and 30 per day; photo uploads 20 requests (up to 5 photos each) per 10 minutes and 100 per day; messages (starting a conversation or replying) 30 per 10 minutes and 300 per day (see also the unanswered-message limit); reports 5 per 10 minutes and 20 per day; other changes (editing or deleting pets and photos, accepting, rejecting or withdrawing applications, rating the other party of an adoption, marking notifications read) 60 per 10 minutes and 500 per day. All changes from one IP address: 500 per 10 minutes. Requesting another verification email: 3 per 15 minutes and 10 per day. Per IP address: 20 new accounts per day and 20 email confirmations per 15 minutes. Sign-in, registration and the admin area have their own limits. Refused attempts count too.

## Known limitations

Not supported today:

- Members can report members and listings, but not ratings or messages. A report doesn't hide or suspend anything by itself, and the reporter isn't told the outcome. Admins have no tools for ratings: an inappropriate comment is removed by the operator by hand.
- Ratings can't be edited, deleted or answered, are visible as soon as they are sent (so retaliation is possible), and there is no protection against several accounts adopting from each other to raise a rating beyond what every adoption costs (a confirmed email address, a listing that stays adopted).
- No password reset, account editing or account deletion. Deletion requests are handled by hand ([account-deletion.md](account-deletion.md)).
- No sign-in with Google, GitHub or other providers.
- Messaging is basic: in-app notifications only (no email or push), no unread counts per conversation, live updates or attachments, and users can't block each other or report messages. Reading a conversation without replying doesn't mark its notification read.
- Public profiles show only the name, join date, ratings and listed pets; there is no bio or other profile information.
- An accepted adoption cannot be undone, and a rejected applicant cannot reapply for the same pet.
- The application lists cannot be searched. The owner's list can only be narrowed to pending applications; the applicant's list has no filter.
- Search covers pet names only; breed can be entered but isn't searchable, location is a country plus a typed locality (no distance or radius search, nearby places or maps), and there is no size field.
- Pets created before ownership was introduced have no owner: they are visible, but nobody can edit, delete or apply for them.
- A fresh installation starts empty. Optional demo data can be created with `pnpm dev:seed` or `pnpm qa:seed` (see the README).

## Before launch

Not implemented yet, and required before real users register (see [production-readiness.md](production-readiness.md) §2):

- Password reset, unless the first release is limited to a small group of known users.

Later ideas (sign-in with Google or GitHub, email notifications) are not planned work; see [progress.md](progress.md) "Optional future ideas".
