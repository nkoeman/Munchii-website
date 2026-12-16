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
- **App feedback** shows the existing private `feedback` submissions, newest first:
  reactions, written comments and voice transcripts from recipe creation and Cook
  Mode completion. Open a submission to see the full text, user, context ID, app
  version/build, language and platform. Missing user profiles remain reviewable by
  UID. This is a read-only view; it does not alter submissions or their retention.
- Recipe creation on behalf of active, verified Munchii Cooks: import text or a
  recipe-text image, edit the draft, attach dish photos, review and publish.

Lists contain 50 records per page. App feedback uses submission time (newest first)
with a document-ID tie-breaker; other lists use Firebase's stable ID order, not signup-date
order. User and report edits use optimistic version checks and target-project
confirmation; production additionally requires typing the project ID. Recipes use
the selected environment automatically: review the draft and click **Publish recipe**.
Recipe creation also requires the four
Cloud Functions described below; no iOS source or Firestore rules were changed.

### Recipe Creation and Deployment

In **Admin → Recipes**, select a verified Cook in the current environment. Paste
recipe text or upload a JPEG, PNG or WebP scan (up to 20 MB/40 megapixels). Crop and
rotate locally, then select **Extract text** to send the prepared scan to Google
Cloud Vision's EU endpoint. Language detection is automatic, including mixed
English/Dutch text. Scans retain up to 6,000 pixels on the longest edge; lossless PNG
is preferred, with high-quality JPEG for larger photographs. Oversized scans ask for
a crop instead of silently shrinking small text. Dish-photo compression is separate.

Compare the source preview with the editable text before creating the draft. Words
with confidence below 0.85 (or missing confidence) are flagged; the first 100 appear
in amber on the image and in a review list. Confidence is a review aid, not a
guarantee: check quantities, units, temperatures and missing lines. Failed extraction
preserves the scan and existing text. Re-extraction asks before replacing edited text.
The source scan is not a dish photo and is never written to Firestore or Storage by
this workflow. Crop/rotate stay local; only **Extract text** sends it to Google.

The existing AI parser creates the draft. Review the title, servings, ingredients
and method; missing servings default to one, as in the app. Add one to five dish
photos, then review and click **Publish recipe** for the selected Cook and environment.
Publication uses the existing recipe validation, text/image
moderation and storage promotion pipeline. Admin permission, Cook eligibility,
account deletion and AI consent are checked on the backend. Delegated admin access
and Cook status are rechecked in the publication transaction.

Drafts remain in the current browser tab only. Refreshing, signing out or switching
environments clears them. After an uncertain publication failure, retry the same
draft: the stable recipe ID prevents duplicate publication. Check the Cook's profile
before discarding an uncertain publication and starting again.

Deploy the accompanying backend changes from the **FoodStrava repository**, not this
website repository. They are in `functions/src/index.ts`,
`functions/src/adminRecipeAccess.ts`, `functions/src/adminRecipeOCR.ts`, `functions/src/adminRecipeConsent.ts` and
`functions/src/recipeSecurity.ts`, plus the Functions package/lock files.
Build and test them, enable Vision, grant API usage to the runtime, then deploy to dev:

```sh
cd "/Users/nielskoeman/VSCode projects/FoodStrava"
npm --prefix functions ci
npm --prefix functions run build
node --test functions/tests/*.test.cjs
gcloud services enable vision.googleapis.com --project foodstrava-e4ef9
gcloud projects add-iam-policy-binding foodstrava-e4ef9 --member=serviceAccount:munchii-publish-runtime@foodstrava-e4ef9.iam.gserviceaccount.com --role=roles/serviceusage.serviceUsageConsumer --condition=None
npx firebase-tools deploy --project foodstrava-e4ef9 --only functions:adminExtractRecipeText,functions:adminRecipeConsent,functions:adminParseRecipe,functions:adminPublishRecipe
```

After checking the workflow with an intentional dev recipe, deploy to production:

```sh
gcloud services enable vision.googleapis.com --project munchii-prod-352ac
gcloud projects add-iam-policy-binding munchii-prod-352ac --member=serviceAccount:munchii-publish-runtime@munchii-prod-352ac.iam.gserviceaccount.com --role=roles/serviceusage.serviceUsageConsumer --condition=None
npx firebase-tools deploy --project munchii-prod-352ac --only functions:adminExtractRecipeText,functions:adminRecipeConsent,functions:adminParseRecipe,functions:adminPublishRecipe
```

These functions use the project's existing recipe runtime service account. Parsing
and publishing use the `OPENAI_API_KEY` secret; OCR uses Google application-default
credentials and needs no new key. That runtime needs Firebase Authentication read access for
revocation checks, plus its existing Firestore, Storage and secret access. Both the
admin and selected Cook must have current AI-sharing consent before OpenAI parsing/
publishing. The admin page checks both accounts before sending content. If your own
consent is missing, read the disclosure, tick the unchecked agreement and select
**Save my consent**. This writes the app-compatible receipt only for the signed-in
admin in the selected environment, then you can retry without losing your recipe.
If the selected Cook is a different account, they must consent through the app;
the portal explicitly identifies this and cannot accept on their behalf. If you
are the selected Cook, your own consent covers that same account. Google extraction is
a separate explicit action, disclosed at the extraction button and confirmed on
each request; it does not treat the OpenAI receipt as Google consent. The portal
never creates consent receipts on users' behalf. The default bootstrap emails match
the website's two founders; if you change
those, also set `ADMIN_RECIPE_EMAILS` in each project's Functions environment.
Delegated administrators use the same private `adminAccess` records as the website.

Publication records the operator UID, Cook UID and timestamp in
`adminRecipePublications/{postId}`, atomically with the post. Keep this collection
inaccessible to client SDKs under the existing deny-by-default rules.

Commit/push the changes in both repositories separately. After pulling the website
changes on the VPS, rebuild as usual:

```sh
cd /opt/munchii-website
docker compose up -d --build
```

The Compose build needs no browser OCR models, additional VPS software, AI key or
Storage permission for the website service account. Google Vision is a metered
service charged to the selected Firebase project. See its
[pricing](https://cloud.google.com/vision/pricing) and
[data handling](https://docs.cloud.google.com/vision/docs/data-usage).
If you have another
reverse proxy in front of Compose, allow request bodies of at least 8 MB and an
upstream timeout of at least 320 seconds for `/admin/api/`. Missing functions produce
an explicit deployment message. Automated tests mock publishing and never create
real recipes; deployment and live verification are separate steps.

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
App feedback reads through the authenticated admin API in the selected environment,
using the existing `createdAt` descending single-field index. No app changes, Cloud
Functions deployment or client-rule changes are needed. The API returns only the
feedback fields and the submitter's display name/username, not arbitrary profile or
document fields. Pagination retains timestamp nanoseconds and works even if the
previous page's last submission expires. The existing 12-month feedback retention
and account-deletion mechanisms continue to apply.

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
