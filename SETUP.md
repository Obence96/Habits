# Habits & Goals: phone version setup

This folder is the phone app: an installable web app (PWA) with cloud sync.
The laptop version one folder up stays unchanged and keeps working on its own.

## A. Try it on the laptop now (no setup needed)

1. Double-click **`Start phone preview.cmd`**. A small server window opens, then Chrome opens `http://localhost:8765`.
2. The app is shown at phone width. For a real phone view in Chrome: press **F12**, then **Ctrl+Shift+M** (device toolbar), and pick e.g. "Pixel 7".
3. Close the server window to stop the preview.

Without cloud sync the data stays only in that browser ("📱 This device only" badge).
To bring in your laptop data: Settings → **Import JSON…** → pick `HabitTracker\habits-goals-backup.json` → *Replace all*.

## B. Cloud sync: Supabase (one time, ~10 minutes)

1. Go to <https://supabase.com>, then **Start your project**. Sign in with GitHub.
2. **New project**: any name (e.g. `habits`), set a database password (store it in your password manager), **Region: Central EU (Frankfurt)**. Then **Create**.
3. In the project, open **SQL Editor → New query**. Paste the content of **`supabase.sql`** and click **Run**. It should say "Success".
4. Open **Authentication → Sign In / Providers → Email**:
   - keep **Email** enabled;
   - turn **Confirm email** *off* (simplest for a personal app), or leave it on and click the link in the email once.
5. Open **Project Settings → API** (or **Data API**). You need:
   - **Project URL**, like `https://abcdefgh.supabase.co`
   - **anon public** key, a long text starting with `eyJ…`
6. Put both into **`config.js`** (or paste them in the app under Settings → Cloud sync on each device).
   The anon key is designed to be public. Your data is protected by your password and the row-level security from `supabase.sql`.
7. In the app: Settings → **Create account** (email + password, at least 8 characters). After that, use **Sign in** on every other device.
8. **After your account exists**, go to Authentication → Sign In / Providers and switch **"Allow new users to sign up"** off, so nobody else can create accounts.

## C. Publish it on GitHub Pages (so the phone can open it)

1. On <https://github.com>, create a **new repository**, e.g. `habits`. It must be **Public** for free GitHub Pages. Only the app code is published; your data never goes to GitHub.
2. Upload the files of this folder (everything except `serve.ps1`, `Start phone preview.cmd` and `SETUP.md` if you like), either with *Add file → Upload files* or with git (Claude can do this step for you).
3. Repository **Settings → Pages**: Source **Deploy from a branch**, Branch **main**, folder **/ (root)**, then **Save**.
4. After ~1 minute the app is live at `https://<your-username>.github.io/habits/`.

## D. Install on your Android phone

1. Open `https://<your-username>.github.io/habits/` in **Chrome** on the phone.
2. Tap **⋮ → Install app** (or "Add to Home screen"). The Habits icon appears on the home screen.
3. Open it, then Settings → Cloud sync → **Sign in**. The phone downloads your data.

## How sync works (short)

- Every change is saved on the device immediately, then sent to the cloud within ~2 seconds when online.
- When the app opens or comes back to the foreground (and every 2 minutes while open), it fetches changes from your other devices.
- Phone and laptop can both be edited offline. When they sync, each habit/day/goal keeps its newest version, so nothing gets overwritten wholesale.
- The first sign-in on a device that already has its own data asks: **Use cloud**, **Use this device**, or **Combine**.

## Updating the app later

Change the files, bump `CACHE` in `sw.js` (e.g. `habits-v2`) and `APP_VERSION` in `config.js`, and upload again.
Installed phones pick up the new version the next time the app is opened online.
