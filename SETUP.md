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

This sets up who can see and change what:

- **Owner:** everything, including people, budget visibility and deleting the project.
- **Editor:** can add and change items, and can see the budget unless the owner switches it off.
- **Viewer:** can see the project but not change it. If "Can see the budget" is off, expenses are never sent to their phone at all.
- **Everyone else:** can see nothing.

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
4. Open a project, tap the person icon at the top, and invite someone by email.
5. On iPhone, add it to your Home Screen: Safari → Share → **Add to Home Screen**.

## Testing without a database

Open the app with `?backend=mock` at the end of the address, for example `http://localhost:5173/?backend=mock`. Each browser tab can then sign in as a different person, using any email and the code `000000`. Changes show up live in the other tabs. This test database is stored in the browser, and it is how the sync was tested.
