# Munchii Marketing Website

Static HTML and CSS marketing site for Munchii, including Privacy Policy, Terms of Use, Recipe & Safety Guidelines, and Help & Contact pages.

## Run Locally

```sh
docker compose up --build
```

Open `http://localhost:8080`.

Clean URLs are handled by nginx, so these routes work in the container:

- `http://localhost:8080/privacy`
- `http://localhost:8080/terms`
- `http://localhost:8080/community`
- `http://localhost:8080/support`

Until the official App Store listing URL is confirmed, the iPhone calls to action open an email to `support@munchii.app` rather than sending visitors to a dead or unverified listing.

## Admin Area

Open `http://localhost:8080/admin` or `https://munchii.app/admin` after deployment.
There are no links or redirects to this area from the public homepage. Public HTML,
CSS and legal content are unchanged. The admin bundle and Firebase Auth are loaded
only on `/admin`; public pages do not load Firebase.

The portal supports:

- Firebase email/password or Google sign-in, restricted on the server to verified
  configured or delegated administrators. `nielskoeman@gmail.com` and
  `davidmarkusse@hotmail.com` are the protected configured administrators by default.
- Separate dev (`foodstrava-e4ef9`) and prod (`munchii-prod-352ac`) projects. Switching
  signs out and clears the previous environment's data. Sessions are memory-only.
- Paginated Firebase Authentication users, including users with no app profile;
  exact email, UID or `@username` lookup (username uses `searchUsernameLowercase`).
- An Admin access column distinguishes server-configured and granted administrators
  from regular accounts. Admin access is separate from Munchii Cook status.
- Administrators can grant/revoke another user's admin access in the selected project.
  Grants require an enabled, email-verified Firebase account and explicit confirmation.
  Self-access and server-configured administrators cannot be changed from the UI.
- Munchii Cook promotion/demotion, verified badge, active Cook status and specialties.
  Follower counts and existing priorities are preserved; missing Cook search fields
  are initialized. A missing profile or account-deletion job prevents edits.
- Open/resolved/dismissed reports, assignment to self, follow-up notes and closure.
  Notes are the latest editable case summary, not an append-only audit history.
  Closure sets `closedAt` once; closed cases are read-only to preserve the existing
  24-month retention semantics. Resolving a report does NOT remove content, ban users,
  send notifications or contact the reporter; those remain separate operator actions.
- Read-only block overview, with an optional blocking-user UID filter.

Lists contain 50 records per page, in Firebase's stable ID order, not signup-date
order. Writes use optimistic version checks and require target-project confirmation;
production additionally requires typing the project ID. No app source, Cloud Functions
or Firestore rules need to be changed by this website deployment.

### First-Time Configuration

1. Copy `.env.example` to `.env` locally and on the VPS. Keep `.env` out of Git.
2. For EACH Firebase project, register/select a Web app in Project settings and fill
   in its API key, auth domain and app ID in `.env`. These web values are public config,
   not service-account credentials. Never use an iOS app ID as the Web app ID.
3. Enable the desired Firebase Authentication sign-in methods (Google and/or email/
   password). Add `munchii.app` and `localhost` to Authentication's authorized domains.
   Create or use the two admin accounts in each project and verify their emails.
   The same email in dev and prod is two separate Firebase identities. Do not manually
   mark arbitrary accounts verified without verifying ownership. Existing app login
   users retain their current authentication providers; Apple-only users must link a
   supported provider through a trusted account-management process first.
4. Create a dedicated service account for this website in EACH project. Grant only
   Firebase Authentication Viewer (`roles/firebaseauth.viewer`) and Cloud Datastore
   User (`roles/datastore.user`), not Owner/Editor. The website only reads Auth users;
   it does not create users or change their passwords/disabled state. Generate its JSON
   key and store it outside this repository, for example `/opt/munchii-admin-secrets/dev.json`
   and `/opt/munchii-admin-secrets/prod.json`. Set `ADMIN_SECRETS_DIR` to that directory.
   The `project_id` in each credential must match its environment's configured project.
5. Restrict access to that directory and allow the container's non-root user (UID/GID
   1000) read access to the files. Mounts are read-only. Never paste keys into chat,
   commit them, put them under `assets`, or include them in an image. Rotate keys if exposed.
6. Keep the supplied email allowlists for the protected bootstrap administrators.
   Manage other administrators through the Users table's Admin access control.
   To remove a configured administrator, remove its email from the server allowlist
   and ensure it does not also have a delegated grant in `adminAccess`.
   `.env` changes require container recreation. Both the token's verified email and the
   current Firebase Auth user record must match; disabled/revoked sessions are rejected.
   Delegated grants are checked on every API request, not cached in token claims.
7. Set `ADMIN_ORIGINS=https://munchii.app` on the VPS. Use HTTPS through your existing
   reverse proxy. Add another exact origin only when intentionally using it. Do not
   expose port 3000; Compose keeps the API on the internal Docker network.
8. Run `docker compose up -d --build` and verify both environments with the intended
   admin accounts. Missing configuration leaves that environment unavailable; it never
   falls back to the other project. Restart the website service too after replacing
   the API container so nginx refreshes its upstream DNS resolution.

No real project reads or writes are made until an authorized administrator signs in.
Test with a non-admin account: it may authenticate with Firebase but must receive 403
from this portal and must never see a user/report/block record. Firebase remains the
identity provider; the email allowlist and private role records are server-controlled.
Cook status is unrelated to administrator access.

### Data and Operations

The API uses the Admin SDK, so it bypasses Firestore client rules. Access checks are
therefore enforced on every API call. Do not weaken the app's existing rules. Restrict
VPS access and protect the service-account keys as production database credentials.
The server returns explicit user/report projections, never password hashes or auth
custom claims. It does not accept arbitrary Firestore paths or arbitrary update fields.

Cook writes merge only creator metadata/search fields plus `lastAdminChange` (actor
UID, time, action). This small last-change stamp lives on the user document, which is
readable according to the app's existing profile rules; it contains no admin email.
Report `adminFollowUp` is stored within the private report document and disappears with
the report under the existing retention worker. No separate notes collection is created.
Confirm the existing report retention worker is deployed and enabled in each project.
User/profile lookup and collection-group block queries depend on the existing Firebase
indexes; default document-ID ordering does not introduce a custom composite index.

Delegated roles live in `adminAccess/{uid}` in the selected project's Firestore. They
bind to the UID, current email and Auth account creation time, so changing an email or
recreating an account does not silently inherit a grant. The record stores enabled,
email, userCreatedAt, updatedBy and updatedAt; it is a current permission record with
a last-change stamp, not a complete audit log. Revocation retains a disabled record.
The inspected app rules deny unmatched collections: keep `adminAccess` inaccessible
to all client SDK reads/writes. Verify the same deny-by-default behavior is deployed
before enabling this release. Do not add client write permission for this collection.
No app or Firestore rules were changed, and no live admin grants are created by deployment.
Removing a grant takes effect on the next request, including existing sessions. Accounts
without a supported sign-in provider must still link Google or email/password to log in.

The portal cannot reset users' passwords, delete accounts,
erase blocks, ban accounts, reopen closed reports, or send report outcome messages.
Use the existing approved workflows for those operations.

### Verification

Docker Desktop is sufficient to build/run the whole website and API. Node tooling is
optional for local development:

```sh
npm ci
npm test
npm run build
npm audit
```

The automated API tests use isolated in-memory fixtures, not your Firebase projects.
For the browser suite, run the Compose site first, then:

```sh
npx playwright install chromium
node tests/admin.browser.js
```

Browser tests intercept Firebase sign-in/API responses with test fixtures. They verify
UI behavior, not live Firebase permissions or delivery. Test actual sign-in, denied
non-admin access, dev/prod separation and one intentional dev mutation after setup;
production mutations are never part of this automated suite.
