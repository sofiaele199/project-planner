# Setting up accounts and sync

Setup takes about 15 minutes. You'll use three services, all on free plans:

- **GitHub** stores the code.
- **Vercel** puts the app online at a web address that works on your phone.
- **Supabase** is the database. It handles email sign-in, storing projects and live updates between people.

## 1. Put the code on GitHub

Create a new **private** repository, for example `project-planner`, and upload everything in the `planner` folder.

## 2. Deploy it on Vercel

1. In Vercel, click **Add New → Project** and import the repository.
2. Leave the settings as they are. `vercel.json` already sets everything. Click **Deploy**.
3. Copy the web address you get, for example `https://project-planner.vercel.app`.

The app now works online in "this device only" mode.

## 3. Add the database through Vercel

1. In your Vercel project, open the **Storage** tab (Marketplace) and choose **Supabase → Create**.
2. Connect it to this project. Vercel then adds the Supabase keys to the project's environment variables for you.
3. Open the new Supabase project with the **Open in Supabase** button.

Already have a Supabase account? You can create the project at supabase.com instead. Then paste its **Project URL** and **anon / publishable key** (Project Settings → API) into `config.js`.

## 4. Create the tables and access rules

1. In Supabase, open **SQL Editor → New query**.
2. Paste the whole of `supabase/schema.sql` and click **Run**. You should see "Success". It is safe to run again.

For an existing installation, back up the database first. Run the entire updated schema immediately before deploying the updated app, then ask everyone to refresh or reopen Plot. Older app versions cannot safely edit protected financial data after the migration and must be updated. Previously joined members and existing budget grants are preserved; unclaimed invitations must be accepted in the notification center. If push was already configured, also rerun `supabase/push.sql` after the schema.

This sets up who can see and change what:

- **Owner:** everything, including people, budget visibility and deleting the project.
- **Editor:** can add and change shared items. Budget access is granted separately by the owner.
- **Viewer:** can see the project but not change it. Budget access is granted separately by the owner.
- **Everyone else:** can see nothing.

New invitations default to no budget access. Owners can grant or revoke access using **Can see the budget** on the project's Share screen. Without access, the database does not send budget totals, expenses, receipts, shopping prices or private budget activity; shared tasks, item names and other free-text fields remain visible. Avoid putting confidential amounts in shared fields.

Revoking access prevents future authorized reads but cannot erase information someone already saw, downloaded or exported. Receipt links issued before revocation may remain usable until they expire. Offline budget edits that haven't synced are discarded if access is revoked.

## 5. Set up sign-in emails

In Supabase, go to **Authentication**:

1. Under **URL Configuration**, set **Site URL** to your Vercel address. Add the same address under **Redirect URLs**.
2. Under **Emails → Magic Link** (it may be labelled "Magic link or OTP"), make the message include the 6-digit code. The code matters on iPhone: a link opens Safari instead of the installed app, but a code works anywhere. Add this line:

   ```
   <h2>Your code: {{ .Token }}</h2>
   ```

3. **Sending limit:** Supabase's built-in email only sends a few messages an hour and is meant for testing. Before inviting several people, connect your own email sender under **Emails → SMTP Settings**. Resend's free plan works and covers 3,000 emails a month.

## 6. Redeploy

Go to Vercel, then **Deployments → ⋯ → Redeploy**, so the app picks up the database keys.

## 7. Check it

1. Open your Vercel address on your phone and tap **Settings** (the gear icon), then **Sign in**.
2. Enter your email, then type in the code you receive.
3. Projects you made on this device before signing in can be moved into your account. You'll be asked once.
4. Open a project, tap the person icon at the top, and invite someone by email. The recipient signs in with that email and accepts the invitation under the notification bell.
5. On iPhone, add it to your Home Screen: Safari → Share → **Add to Home Screen**.

## Push notifications (optional)

Push needs HTTPS, a Supabase Edge Function, and per-device permission. On iPhone/iPad, first add Plot to the Home Screen and open it from there (iOS/iPadOS 16.4 or newer). Each signed-in person then turns on notifications in **Settings** on each device. A person who has never enabled notifications cannot receive a push yet; invitations remain in the notification center.

1. Run `node scripts/generate-vapid-keys.js` privately. Save `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` securely. Use the same keys for all deployments and do not commit the private key.
2. Set `VAPID_PUBLIC_KEY` as a Vercel environment variable and redeploy. For a manually configured installation, add `vapidPublicKey` to `window.PLANNER_CONFIG` in `config.js` instead.
3. Generate a long random webhook secret, for example with `openssl rand -hex 32`. In Supabase Edge Function secrets, set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` from step 1, `VAPID_SUBJECT` to a contact such as `mailto:admin@example.com`, and `PUSH_WEBHOOK_SECRET` to the random secret. Never expose the private key or webhook secret in frontend configuration.
4. Install and link the Supabase CLI to your project, then deploy with `supabase functions deploy plot-push --no-verify-jwt`. The function uses the webhook secret for authentication instead of a user JWT.
5. Enable Supabase Vault, pg_net and pg_cron in your Supabase project. Using a secure SQL client, add two Vault secrets: `plot_push_url` containing `https://YOUR_PROJECT_REF.supabase.co/functions/v1/plot-push`, and `plot_push_secret` containing the same webhook secret as step 3. Use `select vault.create_secret('VALUE', 'NAME');` for each. SQL editors may retain query history, so avoid exposing the secret there.
6. Run `supabase/push.sql` in the SQL editor after `supabase/schema.sql`. It queues notifications and retries failed delivery for up to a day. Invitations are sent only to already-registered recipients who enabled push; project changes go to other joined members, respecting budget visibility. Notifications contain no project details.

Disabling notifications or signing out removes the current device's subscription. Push delivery depends on the browser and its push service; it is not guaranteed to be immediate.

## Testing without a database

Open the app with `?backend=mock` at the end of the address, for example `http://localhost:5173/?backend=mock`. Each browser tab can then sign in as a different person, using any email and the code `000000`. Changes show up live in the other tabs. This test database is stored in the browser, and it is how the sync was tested.

The mock backend is not a security boundary and must not be used for confidential data. Run the automated tests with `node --test tests/*.test.js`. The PostgreSQL privacy integration test runs when `@electric-sql/pglite` is available to Node and otherwise reports itself as skipped.
