# Project Planner

A phone-first planner built from the *Project Planner App Concept* and mockup. It's an installable web app: plain HTML, CSS and JavaScript, with no build step.

## Run it

```bash
python3 -m http.server 5173 --directory planner
```

Then open http://localhost:5173. To use it on a phone, put the `planner` folder on any static host (Netlify Drop, Vercel, GitHub Pages) and choose "Add to Home Screen".

## What works now

- **Home**: project cards (money left, open tasks, confirmed guests), a "This week" summary, and new projects from templates (Pop-up, Photo shoot, Product launch, Dinner, Blank).
- **Budget**: shows Remaining, Spent and Committed, with a list view or a by-category view. Expense statuses are Quoted, Unpaid, Deposit paid and Paid in full. You can add due dates, vendors, receipt photos or PDFs, and notes.
- **Currency conversion** uses Frankfurter rates. The rate is locked when you add an item and refreshed when you mark it paid. You can type the exact amount your bank charged, and each project can have its own base currency.
- **Tasks**: a list grouped into Overdue, This week and Later; a board view you can drag; an "Assigned to me" filter; and swipe right to finish a task.
- **To buy**: items with a price go into the budget as Committed. Ticking an item marks its budget line Paid. There is a progress line and a group-by-store option.
- **Guests**: a status dropdown, count tiles, search, status and group filters, plus-ones, CSV import and export, and check-in mode.
- **Share screen**: people and roles, a "Can see the budget" toggle, project settings, Excel/CSV exports, a one-page PDF summary and an activity log.
- **Project menu (⋯ at the top of a project)**: a full accounting report as a PDF (budget summary, totals by category, and every expense with vendor, original currency, rate, paid and outstanding, plus shopping, tasks and guests), CSV spreadsheets, a complete project data file (JSON), and Delete project for the owner. Exports omit budget totals, expenses and shopping prices for people without budget access.
- **Notifications**: project invitations and reminders under the bell (payments, tasks, unanswered guests, event countdown, low budget).
- **Offline**: the app works without signal. Rates you add offline fill in once you're back online.

## Accounts and sync

When accounts are connected, the app opens on a sign-in screen and shows nothing until you sign in with your email and a 8-digit code. Projects then sync live between people and devices.

- **Roles and budget privacy:** Owners can grant individual Editors or Viewers budget access using "Can see the budget"; new invitations do not have it by default. Supabase restricts budgets, expenses, receipts and shopping prices to authorized people. Existing grants are retained when upgrading.
- **Invites:** owners invite people by email, and the invite opens in your mail app. Invited people sign in with that email address and accept the invitation under the notification bell before the project appears.
- **Push notifications:** after server setup, each person can turn on notifications in Settings for invitations and changes to shared projects, including when Plot is closed. On iPhone, install Plot on the Home Screen first.
- **Offline:** changes made without signal wait on the phone and upload when you're back online. If two people edit the same item, the most recent save wins. Edits to different items never clash.
- **Receipts:** photos are stored privately in the project's file storage.

Shared free-text fields such as task and item names remain visible to project members, so don't put confidential amounts there. Revoking access cannot erase information already seen, downloaded or exported; previously issued receipt links can remain valid until they expire. The mock backend is for testing only and is not a privacy boundary.

See **SETUP.md** for setup and the required database migration before deploying this version.

## Not built yet

- Phone and email reminders. For now, reminders show inside the app.
- RSVP links for guests

## Files

- `app.js`: all app logic
- `sync.js`: keeps each device in step with the database
- `backend.js`: connects to Supabase, plus a test backend (`?backend=mock`)
- `supabase/schema.sql`: the database tables and access rules
- `supabase/push.sql` and `supabase/functions/plot-push/`: optional push delivery and access rules
- `config.js`: your Supabase address and key, filled in automatically on Vercel
- `styles.css`: the design
- `sw.js`: offline caching
- `manifest.webmanifest`: lets the app install on a phone
