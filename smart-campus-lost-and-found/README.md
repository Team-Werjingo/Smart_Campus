# Smart Campus Lost & Found

TanStack Start + Tailwind, connected to your own Supabase project.

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the Supabase URL and publishable key.
3. Run your main schema, then `supabase/fixes.sql`, in Supabase SQL Editor.
4. For a new installation or when migrating from the previous embedding schema, run `supabase/clip-migration.sql` once to switch the embedding tables to CLIP's 512 dimensions. It clears existing embeddings, so do not rerun it on a live CLIP installation. For an existing CLIP installation, run `supabase/softmax-matching.sql` once instead; it preserves embeddings and refreshes scores as relative confidence values.
5. Deploy the Supabase Edge Function with gateway JWT verification disabled so browser CORS preflight requests can reach the function. The function validates the user's Bearer token itself:
   ```sh
   supabase functions deploy embed-item --no-verify-jwt
   ```
6. In Supabase -> Authentication -> Email Templates -> "Magic Link", include
   `{{ .Token }}` so the admin verification email displays its 6-digit code.
   Keep `{{ .Token }}` in "Confirm signup" as well for new account verification.
7. Run `npm run dev`.

## Admin dashboard

The app's admin dashboard is available at `/admin` to accounts whose database
profile role is `admin` or `superadmin`. New accounts are assigned `user` by
default. To configure one superadmin:

1. Run `supabase/admin-dashboard.sql` in the Supabase SQL Editor **after**
   `fixes.sql` and `clip-migration.sql`. If you already applied an earlier
   version of the admin dashboard SQL, run the updated file again to create
   the admin user-list RPC used by the redesigned dashboard.
2. In Supabase project settings -> Edge Functions -> Secrets, set `ADMIN_EMAIL`
   to the one email address that should be eligible for superadmin bootstrap.
   This is a server-side Edge Function secret; do not add it to any `VITE_*`
   variable or browser bundle. Supabase supplies the function service-role
   credential at runtime; do not copy it into the app.
3. Deploy the bootstrap function:
   ```sh
   supabase functions deploy admin-bootstrap --no-verify-jwt
   ```
   Each function validates the caller's Supabase access token itself. The
   bootstrap function promotes only the exact configured email, and refuses
   to replace an already established superadmin.
4. Deploy the admin MFA function:
   ```sh
   supabase functions deploy admin-mfa --no-verify-jwt
   ```
   Admins and superadmins sign in with their normal email and password. When
   they open `/admin`, the app emails a six-digit OTP that must be verified
   before the dashboard and its data become available. Each code expires after
   two minutes; a replacement can be requested once it expires.

The dashboard has sidebar sections for the overview, disputes, users, reports,
matching performance, office-held items, and settings. The Disputes section
lists student cases and lets admins request information, approve or reject an
ownership claim, or close a case without action. The overview loads counts and
report charts from Supabase and supports 7-day, 30-day, 90-day, and all-time
ranges. The reports section shows lost and found items side by side; matching
performance shows paginated `score_comparison` rows with found and optional
lost photos, lost descriptions, optional found descriptions, and similarity
scores. The office-held section lists all found items marked `kept_with =
'office'`. The superadmin can change roles after confirmation and adjust the
matching threshold in Settings; admins can view user activity but cannot
change roles or matching settings. The users view counts reports by their
owner and treats `status = 'returned'` as a returned report. The current report
schema does not include an item-category field, so the category-style overview
chart is represented by Lost/Found report type rather than inferred categories.

The SQL migration defaults every profile to `user`, blocks direct client role
updates, and gates admin report/match reads with RLS. Only a verified
superadmin can use the database RPCs to change roles or the match threshold;
the one configured server-side bootstrap is the only initial superadmin path.
Threshold changes apply to future matching runs; existing comparisons are not
recalculated automatically. Review the migration against any custom policies
in your project before applying it.

Superadmin sign-in uses the account's Supabase Auth credentials. `ADMIN_EMAIL`
is only an Edge Function secret used to authorize the one superadmin account;
do not place the account password or service-role key in a `VITE_*` variable or
browser code. Set or rotate the password through Supabase Auth.

Each report compresses its selected image in the browser to a maximum dimension of 1600 pixels and a target of about 500 KB before uploading it to Supabase or generating an embedding. Images and lost-item descriptions are embedded with `Xenova/clip-vit-base-patch32` (CLIP ViT-B/32) using `@huggingface/transformers`; the model returns normalized, 512-dimensional image and text embeddings in its shared space. Lost descriptions use the prompt template `a photo of a lost {description}`. The app begins loading CLIP resources during browser idle time so they are usually ready before a user reaches the report form. For each open lost report, the backend calculates cosine similarity against active found-item photos, multiplies scores by 100, and applies softmax across those candidates. Stored match scores are therefore relative confidence probabilities for a lost report—not raw cosine similarity or an absolute probability that an item belongs to someone. Pairs above the configured threshold are saved to `score_comparison`; the user dashboard displays the top five scores per open lost report, while the admin dashboard can browse every comparison row. Run `supabase/clip-migration.sql` once in the Supabase SQL Editor before using the browser CLIP flow. The initial relative-confidence threshold is `0.30`, adjustable in increments of `0.01`. Once the admin migration is applied, use the
superadmin dashboard to adjust it (application users cannot update this table
directly). A database owner can still set it manually in SQL Editor during
initial setup:

```sql
update matching_settings
set cosine_threshold = 0.35
where singleton = true;
```

## Ownership verification

The match-details screen can verify a lost-item claimant using the found-item
photo and a finder-provided private ownership clue. The claimant answers three
AI-generated questions; their answers are sent to the finder for manual review.
The finder can approve or decline the claim and optionally explain a decline.
The private clue, expected answers, and submitted answers stay in server-only
tables, and row-level security blocks chat until the finder approves. Finders
enter the private clue
when reporting an item or from the found report in **Your reports** on the
dashboard. Existing found reports need a clue added before verification works.

To enable it:

1. Run `supabase/ownership-verification.sql` in the Supabase SQL Editor after
   the main schema and `supabase/fixes.sql`.
2. Create a Groq API key in [GroqCloud](https://console.groq.com/keys)
   and add it as a Supabase Edge Function secret. Do not put it in `.env`,
   `VITE_*` variables, or browser code:
   ```sh
   supabase secrets set GROQ_API_KEY=YOUR_GROQ_API_KEY
   ```
3. Deploy the function; it validates the caller's Supabase access token itself:
   ```sh
   supabase functions deploy ownership-verification --no-verify-jwt
   ```

The function uses Groq's vision-capable `qwen/qwen3.8-27b` model with JSON
output to generate questions. Groq offers low-latency inference and
account-dependent rate limits; availability and free usage depend on the
current Groq plan and your organization's limits. The verification screen
discloses that the found-item photo and private clue are sent to Groq. The
claimant's submitted answers are shown only to the finder for review. Review Groq's
[model documentation](https://console.groq.com/docs/vision) and
[rate limits](https://console.groq.com/docs/rate-limits) before enabling this
for real users. Request-limit errors do not consume an attempt, and temporary
provider-unavailable responses are retried briefly.

## In-app notifications

The notification bell shows a persistent, user-scoped inbox for new matches,
ownership verification requests and decisions, and handover proposals,
reminders, and completion. Notifications are created by database triggers and
link to the related match; unread notifications can be marked read individually
or all at once.

Run `supabase/notification-service.sql` after `fixes.sql`,
`ownership-verification.sql`, and `handover-workflow.sql`. Then run
`supabase/disputes-workflow.sql` after `admin-dashboard.sql` and the notification
service migration. Students and finders can raise a case from the match screen,
attach an optional private evidence photo, and respond to admin information
requests. Administrators can review the reports, match score, verification
attempts, messages, handover history, and case updates. Case decisions create
in-app notifications for participants. The app checks for handover reminders
within 24 hours of an accepted handover while a user is signed in. Notifications
are in-app only; email, SMS, and browser push delivery are not configured.

## Deploy to Netlify

The repository's app directory is `smart-campus-lost-and-found`, so set the
Netlify **Base directory** to that folder. Netlify will use `netlify.toml` for
the build configuration:

- Build command: `npm run build`
- Publish directory: `dist`

Add these environment variables in Netlify under **Project configuration ->
Environment variables** for the deploy context:

- `VITE_SUPABASE_URL`: your Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: your Supabase publishable/anon key

Do not upload `.env`. The `NITRO_PRESET=netlify` setting in `netlify.toml`
builds the TanStack Start server as a Netlify function.
