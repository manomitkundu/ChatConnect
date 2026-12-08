# 💬 ChatConnect — Setup & Run Guide

ChatConnect is a real-time chat web application: one-to-one messaging with live updates, typing indicators, delivery/read receipts, file attachments, editable profiles (name, @username, bio, photo upload & removal), contact management, blocking, privacy controls (online status / last seen), dark mode, and optional Google sign-in.

It has two parts:

| Folder | What it is | Runs on |
|---|---|---|
| `backend/` | Node.js API server (Express + MongoDB + Socket.IO) | `http://localhost:5000` |
| `frontend/` | React web app (Vite dev server) | `http://localhost:5173` |

This guide assumes you know **nothing** and walks you through every single step: installing the tools, creating every free account, generating every credential, filling in the two configuration files, and running the app. Follow it top to bottom.

**Estimated time: ~45 minutes.** Everything below uses free tiers only.

---

## Table of contents

1. [Languages, tools & exact versions](#1-languages-tools--exact-versions)
2. [What you need before starting](#2-what-you-need-before-starting)
3. [Get the code onto your laptop](#3-get-the-code-onto-your-laptop)
4. [Set up MongoDB Atlas (the database)](#4-set-up-mongodb-atlas-the-database)
5. [Set up Cloudinary (file & photo storage)](#5-set-up-cloudinary-file--photo-storage)
6. [Set up Google Sign-In (OAuth)](#6-set-up-google-sign-in-oauth)
7. [Set up Google App Password (email for password resets)](#7-set-up-google-app-password-email-for-password-resets)
8. [Create `backend/.env`](#8-create-backendenv)
9. [Create `frontend/.env`](#9-create-frontendenv)
10. [Run the project](#10-run-the-project)
11. [Using the app (first time)](#11-using-the-app-first-time)
12. [Testing with two users](#12-testing-with-two-users)
13. [Troubleshooting](#13-troubleshooting)
14. [Production build (optional)](#14-production-build-optional)

---

## 1. Languages, tools & exact versions

### Runtime & languages

| Item | Version / notes |
|---|---|
| Node.js (JavaScript runtime) | **v24.19.0** verified. Node 18 or newer works. |
| npm (package manager, ships with Node.js) | **12.0.2** |
| Language — API server | JavaScript (ES Modules, Node.js) |
| Language — frontend | JavaScript (ES Modules, React) |
| Markup & styling | HTML5, CSS3 (custom design-system CSS, no CSS framework) |
| Database language | MongoDB (stored on MongoDB Atlas cloud) |

### Backend dependencies (exact installed versions)

Installed with `npm install` from the `package.json` in `backend/`:

| Package | Version | What it does |
|---|---|---|
| `express` | **4.22.3** | HTTP server & API routes |
| `mongoose` | **8.24.4** | MongoDB database models & queries |
| `socket.io` | **4.8.4** | Realtime events (live messages, typing, presence, receipts) |
| `express-session` | **1.19.0** | Login sessions (cookie: `connect.sid`) |
| `connect-mongo` | **5.1.0** | Stores those sessions inside MongoDB |
| `bcryptjs` | **2.4.3** | Hashes passwords (never stored in plain text) |
| `google-auth-library` | **11.3.0** | Verifies the Google Sign-In ID token on the server |
| `multer` | **1.4.5-lts.2** | Receives uploaded files in HTTP requests |
| `cloudinary` | **2.11.0** | Uploads files/photos to Cloudinary |
| `nodemailer` | **10.1.1** | Sends password-reset emails via SMTP |
| `cors` | **2.8.6** | Allows the frontend origin to call the API |
| `dotenv` | **16.6.1** | Loads `backend/.env` variables |

### Frontend dependencies (exact installed versions)

Installed with `npm install` from the `package.json` in `frontend/`:

| Package | Version | What it does |
|---|---|---|
| `react` | **18.3.1** | UI framework |
| `react-dom` | **18.3.1** | React renderer for the browser |
| `socket.io-client` | **4.8.4** | Realtime connection from the browser |
| `react-hot-toast` | **2.6.1** | Toast notifications |
| `vite` | **5.4.21** | Dev server & build tool (port 5173) |
| `@vitejs/plugin-react` | **4.7.0** | Vite plugin for React |

> The exact version numbers above are what **this exact project was verified with** (queried with `npm ls`). You don't need to match them by hand — `npm install` reads the version ranges in each `package.json` and installs a compatible set automatically.

---

## 2. What you need before starting

| # | Need | Where to get it | Cost |
|---|---|---|---|
| 1 | A laptop with Windows, macOS or Linux | — | — |
| 2 | Internet connection | — | — |
| 3 | Node.js 18+ and npm | [https://nodejs.org](https://nodejs.org) | Free |
| 4 | A Google account (for Google Sign-In, and Gmail app password) | you very likely have one | Free |
| 5 | A second Google/email account **for testing** | create one free | Free |
| 6 | MongoDB Atlas account | [https://www.mongodb.com/cloud/atlas](https://www.mongodb.com/cloud/atlas) | Free (M0 tier) |
| 7 | Cloudinary account | [https://cloudinary.com](https://cloudinary.com) | Free plan |

### Installing Node.js (step by step)

1. Go to **https://nodejs.org** and download the **LTS** installer for your operating system (the version marked "LTS" — long-term support).
2. Run the installer and keep clicking **Next** (accept the defaults; the options it pre-selects are all correct).
3. When it finishes, open a **terminal**:
   - **Windows:** press the Start button, type `powershell`, press Enter.
   - **macOS:** press `Cmd + Space`, type `terminal`, press Enter.
   - **Linux:** open your usual terminal app.
4. Type this and press Enter:

   ```
   node --version
   ```

   You should see something like `v24.19.0` (or any `v18.x`, `v20.x`, `v22.x`, `v24.x` — all fine).
5. Then type:

   ```
   npm --version
   ```

   You should see a version number. If **both commands print versions**, Node.js is installed correctly. If "node is not recognized" — restart your laptop once, then try again.

---

## 3. Get the code onto your laptop

1. Copy the **entire project folder** (this folder — `boogey-minor` — containing `backend/` and `frontend/`) onto your laptop, e.g. to the Desktop, or receive it as a ZIP and extract it.
2. **Do not** rename or delete the internal folders. The final structure must look like:

   ```
   boogey-minor/
   ├── README.md        ← this guide
   ├── backend/
   │   ├── package.json
   │   ├── .env         ← you will create this
   │   └── src/...
   └── frontend/
       ├── package.json
       ├── .env         ← you will create this
       └── src/...
   ```
3. If the folder came from a ZIP, right-click → **Extract All** first. Do not run anything from inside the ZIP without extracting.

---

## 4. Set up MongoDB Atlas (the database)

This is where users, messages and sessions are stored. It's a free cloud MongoDB.

1. Go to **https://www.mongodb.com/cloud/atlas** and click **Try Free / Sign Up**. Sign up with your email (a normal username/password signup is fine — you don't need anything special).
2. It asks a few "tell us about yourself / personal vs. company" questions — answer anything, it doesn't affect anything.
3. On the **"What's your goal?"** style screen choose **"Learn MongoDB" / "I'm building something new"** — or simply close any tour wizard. What matters is landing on your **Clusters** page.
4. Create a **cluster**:
   - Click **Create** (or "Create Cluster" / "+ New Cluster").
   - Cluster template: choose **M0 — Free tier** (the 512MB free one, provider AWS, pick the region closest to you — defaults are fine).
   - Click **Create Deployment**. A cluster takes 1–3 minutes to spin up.
5. Create a **database user** (usually shown right after the cluster is created):
   - On the **Connect** dialog or via **Security → Database Access → Add New Database User**:
     - Authentication method: **Password**.
     - Pick a username, e.g. `chatconnect-user`.
     - Pick a **strong password**. Use the **Autogenerate Secure Password** button and **copy it somewhere safe right now** (Notepad). You cannot see it again later, and the app needs it.
     - From the "built-in role" dropdown pick **Read and write to any databases**.
     - Click **Add user** / **Create user**.
   - > ⚠️ **Important — password special characters.** If your password contains characters like `@`, `:`, `/`, `#` or spaces, they must be **URL-encoded** when placed inside the connection string later. Simplest fix: choose a password with **only letters and numbers** (the autogenerated one usually is safe, letters+numbers+symbols). See the note in step 7.
6. **Network access** (this trips everyone — do not skip):
   - Left sidebar → **Network Access** → **Add IP Address** → click **ALLOW ACCESS FROM ANYWHERE** (`0.0.0.0/0`) → **Confirm**.
   - Wait until the entry's status becomes **Active**.
   - Why: your laptop's public IP changes (especially Wi-Fi), and if Atlas doesn't know your IP, the app cannot connect at all.
7. **Get the connection string:**
   - Go to **Database** (left sidebar) → your cluster → click **Connect**.
   - Choose **Drivers**.
   - Driver: **Node.js** (any version shown).
   - It shows a string like:

     ```
     mongodb+srv://chatconnect-user:<db_password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
     ```

   - Copy this string to Notepad and edit it:
     1. Replace `<db_password>` with your **actual database-user password** from step 5.
        - ⚠️ **URL-encoding:** if your password contains special characters, replace them with their codes: `@` → `%40`, `:` → `%3A`, `/` → `%2F`, `#` → `%23`, `?` → `%3F`, `%` → `%25`, `&` → `%26`, space → `%20`. **Cleanest option: if the sign-in fails later, generate a new password that uses only letters + numbers.**
     2. Right after `.mongodb.net` and before the `?`, **insert a database name with a slash**, like this:

        ```
        mongodb+srv://chatconnect-user:MYSECRETPASSWORD@cluster0.xxxxx.mongodb.net/chatconnect?retryWrites=true&w=majority
        ```

        (The name `chatconnect` is a free choice — any lowercase name works. Collections are created automatically; you never have to build them by hand.)
8. Keep this full string handy — it goes into `MONGO_URI` in [section 8](#8-create-backendenv).

> ℹ️ Where it lives later: on your cluster page, **Browse Collections** will show the collections `users`, `messages` and `sessions` appear automatically after you first use the app. Nothing is created during setup — that's normal.

---

## 5. Set up Cloudinary (file & photo storage)

Every chat attachment (images, PDFs, ZIPs, …) and profile photo is uploaded to Cloudinary.

1. Go to **https://cloudinary.com** → **Sign up for free** (email + password signup works; a Google signup also works).
2. Finish any onboarding questions — choose anything ("Other", etc.). You'll land on the **Dashboard** (a "Getting started" checklist is shown — that's fine).
3. On the dashboard find the three values you need (they're the first thing on the **Dashboard** page):
   - **Cloud name** — e.g. `something-12345`
   - **API Key** — a number like `123456789012345`
   - **API Secret** — click the eye / copy button to reveal and copy it.
   - If you can't find them, they're also under **gear icon (Settings) → Access Keys**.
4. Copy all three somewhere safe. They go into `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` in [section 8](#8-create-backendenv).

### ⚠️ VERY IMPORTANT — allow PDF and ZIP delivery

Without this exact step, **ChatConnect cannot send PDF or ZIP attachments** (Cloudinary keeps blocking their download links). Do it once, exactly:

1. In the Cloudinary console, click the **gear icon** to open **Settings**.
2. In the left menu of the settings choose **Product Environment Settings**.
3. Click the **Security** tab at the top.
4. **Scroll down the page** until you see the checkbox labelled **"Allow delivery of PDF and ZIP files"**.
5. **Tick that checkbox.**
6. Click **Save**.

Note this setting: it frees media delivery for your whole account/plan, so it must be done **before** you rely on attachments. Images work either way; PDFs and ZIPs specifically need it.

**App limits to know:** chat attachments up to **10 MB** each, **up to 5 files per message**; profile photos up to **1 MB**. (Enforced in the code with clear error messages.)

---

## 6. Set up Google Sign-In (OAuth)

This enables the **"Sign in with Google"** button. If you skip this entire section, the app still runs completely normally with email + password — only the Google button shows a polite "Google sign-in is not configured yet." message. Do this at any time, but it must exist for the button to work.

> Both `backend/.env` and `frontend/.env` need the **same** Google Client ID (sections 8 & 9), so set this up before filling the env files.

1. Go to **https://console.cloud.google.com** and sign in with your Google account.
2. Create a project:
   - Top bar next to the "Google Cloud" logo → project dropdown → **New Project**.
   - Name: `chatconnect` (anything is fine) → **Create**.
   - Make sure the new project is **selected** in the top-bar dropdown.
3. Configure the OAuth consent screen:
   - Left menu (☰) → **APIs & Services → OAuth consent screen**.
   - User type: **External** → **Create**.
   - Fill the required basics: **App name** (e.g. `ChatConnect`), **User support email** (your email), **Developer contact email** (your email). Everything else can stay default → **Save**.
   - On the **Audience** page make sure **Publishing status = Testing** is fine for now — see the big reminder below.
4. ⚠️ **VERY IMPORTANT — Test users:**
   > While the app is in **Testing** status, **only people you explicitly add as "Test users" can sign in — everyone else gets an "Access blocked" error** (this is not a bug in the app; it's Google's safety gate).
   - On **OAuth consent screen → Audience** (or the older "Test users" tab):
   - Click **+ Add Users**, type **every Gmail address you plan to log in with** (yours, your friend's, the test account) — each must be a Google account.
   - Click **Save**.
   - **Alternative:** click **Publish App** to move the consent screen to "In production". For a personal project this silences the test-users gate entirely (Google may later ask for verification only if you add sensitive scopes — ChatConnect requests only basic profile/email scopes, so publishing is fine).
5. Create the OAuth **Client ID**:
   - Left menu → **APIs & Services → Credentials** → **+ Create Credentials → OAuth client ID**.
   - Application type: **Web application** → **Create**/Next.
   - **Name:** `chatconnect-web` (anything).
   - **Authorized JavaScript origins:** click **Add URI** and type exactly:
     - `http://localhost:5173`
     - ⚠️ Exactly this. **No trailing slash. Do NOT use `127.0.0.1`** — the app must be opened at `http://localhost:5173` (see section 10), and Google rejects origins that aren't listed here. If you later test on a machine over LAN, add that specific origin as an extra URI.
   - **Authorized redirect URIs:** leave **empty** (ChatConnect uses Google's popup/ID-token flow; nothing redirects back to your server).
   - Click **Create**.
6. A dialog shows your **Client ID** — a long string ending in `.apps.googleusercontent.com`. **Copy it** (it's not a secret in the way keys are — it also lives in the browser — but treat it carefully anyway).
7. You'll use this **one same Client ID in both env files**:
   - `backend/.env` → `GOOGLE_CLIENT_ID=...`
   - `frontend/.env` → `VITE_GOOGLE_CLIENT_ID=...`
   - They must be **identical**, or Google sign-in fails with a mismatch error.

---

## 7. Set up Google App Password (email for password resets)

The "Forgot password?" feature emails a reset link. That email is sent **from your own Gmail account** using an *app password* (a special 16-character password that programs can use without your real Gmail password).

> If you skip this section, the app still runs — password-reset emails are simply printed to the backend terminal instead of being emailed (the server logs this clearly at startup: `Mailer: SMTP not configured`). Enable this when you want real emailed links.

1. **Prerequisite — turn on 2-Step Verification first** (app passwords only exist when it's on):
   - Go to **https://myaccount.google.com** → click **Security** (left list).
   - Find **2-Step Verification** → click it → log in → click **Next/**Get started and follow the prompts (usually SMS prompt → done). When it says "2-Step Verification is on", you're set.
2. Now create the app password:
   - Still in **https://myaccount.google.com → Security**: scroll to the **"How you sign in to Google"** section and click **App passwords** (if you can't spot it, use the *Search settings* box at the top of the Google Account page and type "app passwords").
   - It may ask for your Gmail password again → type it.
   - Under **"App name"** type e.g. `chatconnect` → click **Create**.
   - A yellow box displays a **16-character password** (like `abcd efgh ijkl mnop`). **Copy it now** — you can't reopen that exact one later (you can always create a new one).
3. These two values go into `backend/.env`:
   - `SMTP_USER=` **your full Gmail address**, e.g. `you@gmail.com`
   - `SMTP_PASS=` the **16-character app password**. ⚠️ Spaces are fine — the app strips them automatically. Do **not** use your real Gmail password.
   - Optional: `SMTP_FROM=` another email you want displayed as the sender (e.g. `you@gmail.com`). If omitted, the app uses `SMTP_USER` automatically.
4. You never need to configure the mail server itself — the app defaults to Gmail's SMTP (`smtp.gmail.com`, port 587). Advanced users can override with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` — but the defaults are already correct, so leave them out.
5. Test accounts: reset links are **valid for 1 hour**, and users are identified by the email they registered with.

---

## 8. Create `backend/.env`

The backend reads its configuration from a file named exactly `.env` **inside the `backend/` folder** (next to `package.json`).

### Create the file (if `.env` already exists, open & edit it instead)

1. Open the `backend` folder in a file dialog/code editor (VS Code is ideal; plain Notepad works).
2. Create a new file and **name it exactly** `.env` — all lowercase, nothing before the dot.
   - ⚠️ **Windows trap:** Notepad may save it as `.env.txt` (invisible to you!). To avoid this in File Explorer: View → Show → **File name extensions** — then rename to remove `.txt` if it appears.
3. Paste the template below and fill your values.

### Template

```env
PORT=5000
CLIENT_URL=http://localhost:5173
SESSION_SECRET=TYPE_A_LONG_RANDOM_STRING_HERE
MONGO_URI=mongodb+srv://chatconnect-user:YOUR_DB_PASSWORD@cluster0.xxxxx.mongodb.net/chatconnect?retryWrites=true&w=majority
CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME
CLOUDINARY_API_KEY=YOUR_API_KEY
CLOUDINARY_API_SECRET=YOUR_API_SECRET
GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
SMTP_USER=you@gmail.com
SMTP_PASS=YOUR_16_CHAR_APP_PASSWORD
SMTP_FROM=you@gmail.com
FRONTEND_URL=http://localhost:5173
```

### Every variable explained — required vs. optional

| Variable | Is it required? | What it is / where it comes from | What happens without it |
|---|---|---|---|
| `SESSION_SECRET` | ✅ **REQUIRED** | Any long random text you invent (it encrypts login cookies). Make it 32+ characters of letters/numbers mixed. | **The server refuses to start** and prints `Missing required env: SESSION_SECRET`. Tip: use a password manager's "generate password", or in a terminal run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and copy the output. |
| `MONGO_URI` | ✅ **REQUIRED** | The Atlas connection string from **section 4, step 7** (with real password and `/chatconnect` database name). | **The server refuses to start** and prints `Missing required env: MONGO_URI`. |
| `PORT` | Optional | Port of the API server. | Defaults to `5000`. Only change if something else occupies 5000 — then also change the matching proxy target in `frontend/vite.config.js`. |
| `CLIENT_URL` | Optional | The address where the frontend runs (used for CORS + realtime permissions). | Defaults to `http://localhost:5173`. Keep it as-is for this guide. |
| `GOOGLE_CLIENT_ID` | Optional (but needed for Google button) | The OAuth Client ID from **section 6, step 6** — the **same string** you'll also put in `frontend/.env`. | Google button shows "Google sign-in is not configured yet." — email+password signup is unaffected. |
| `CLOUDINARY_CLOUD_NAME` | Optional (but needed for attachments/photos) | From **section 5, step 3**. | Server still boots but warns; chat attachments and profile photos are disabled. |
| `CLOUDINARY_API_KEY` | Optional | From **section 5, step 3**. | Same as above. |
| `CLOUDINARY_API_SECRET` | Optional | From **section 5, step 3** (the one behind the eye icon). | Same as above. |
| `SMTP_USER` | Optional (but needed for password-reset emails) | Your full Gmail address from **section 7**. | Server still boots; reset links are printed to the backend console instead of emailed. |
| `SMTP_PASS` | Optional (but needed for password-reset emails) | The 16-char **app password** from **section 7** — NOT your normal Gmail password. Spaces are stripped automatically. | Same as above. |
| `SMTP_FROM` | Optional | The "From" email address on reset emails. | Defaults to `SMTP_USER`. |
| `FRONTEND_URL` | Optional | Base address used only to build password-reset links. | Defaults to `http://localhost:5173`. Keep it. |

### Formatting rules (avoid 20 minutes of pain)

- **No quotes** around values — ever. Right: `PORT=5000`. Wrong: `PORT="5000"`.
- **No spaces** around `=` or at the end of lines.
- **No duplicate** variable names in the file.
- The filename is exactly `.env` — hidden-file naming rules apply (Windows: enable "File name extensions", see above).
- **Save after every change.** The file is read **once when the server starts** — if you edit it while the backend is running, stop and restart the server afterwards (section 10).

---

## 9. Create `frontend/.env`

The frontend keeps only one secret: the Google Client ID.

1. Create a file named exactly `.env` **inside the `frontend/` folder** (next to its `package.json`) — same steps as before (hidden extensions caution!).
2. Paste this **single line**, with the Client ID from **section 6, step 6**:

```env
VITE_GOOGLE_CLIENT_ID=YOUR_CLIENT_ID.apps.googleusercontent.com
```

Notes:
- The `VITE_` prefix is required — Vite only exposes variables starting with `VITE_` to the web app.
- This **must be the exact same ID** as `GOOGLE_CLIENT_ID` in `backend/.env`, otherwise Google sign-in fails with a client-mismatch error.
- If you skipped section 6, you can create this file later — everything else works and the Google button simply shows a friendly "not configured" message.
- Frontend-only changes like this are picked up when you (re)start the dev server.

---

## 10. Run the project

> ⚠️ **Order matters: start the backend FIRST, then the frontend.** The frontend expects the API to already exist at `http://localhost:5000`.

- Commands below are identical on Windows / macOS / Linux. On Windows, use PowerShell (or any terminal).
- You will keep **both terminals open** for as long as you use the app.

### Terminal 1 — start the backend

```
cd backend
npm install
npm run dev
```

What happens:
1. `npm install` — downloads all backend packages (few minutes; runs once per laptop, and again only if `package.json` changes).
2. `npm run dev` — starts the server with auto-restart on code changes (`npm start` starts it once without watch — either is fine).

A healthy startup prints roughly:

```
> chatconnect-server@1.0.0 dev
> node --watch src/index.js

MongoDB Atlas connected
Mailer: SMTP ready                                  ← or: "Mailer: SMTP not configured (missing: SMTP_USER, SMTP_PASS), reset emails will log to console"
Server listening on :5000
```

Possible extra messages — and what they mean:
- `Optional env missing: GOOGLE_CLIENT_ID (Google sign-in disabled)` → you skipped section 6 (or it's typo'd). The app works; only the Google button is off.
- `Optional env missing: CLOUDINARY_* (attachments/profile photos disabled)` → Cloudinary keys missing. Same story.
- `Missing required env: ...` → the server **exits by design**: open `.env`, fix the listed variable, save, restart.
- `Failed to start server: <message>` → usually the Atlas URI (wrong password, special characters not URL-encoded, or Network Access not `0.0.0.0/0`) — recheck section 4.
- **"MongoDB Atlas connected" never appears / slow 30s+** → connection problem, see [Troubleshooting](#13-troubleshooting).

### Terminal 2 — start the frontend

```
cd frontend
npm install
npm run dev
```

Successful output ends with something like:

```
  ➜  Local:   http://localhost:5173/
  ➜  ready in xxx ms
```

### Open the app

In your browser (Chrome, Edge, Firefox — anything modern):

> 🌐 Go to **`http://localhost:5173`** — always open exactly this address.
>
> Do **not** use `http://127.0.0.1:5173` and don't append a slash: Google Sign-In validates the browser origin against the list from section 6 (which is `http://localhost:5173`), and login cookies are stored per exact origin. One org, one address.

**Fast health check** — while the app is open you can also confirm the API directly:
- Visit `http://localhost:5000/api/health` — should show `{"ok":true, "time":"..."}`.

### Stopping / restarting

- Stop a server: click into its terminal and press `Ctrl + C`.
- Restart after changing **any** `backend/.env` value or backend code: `Ctrl + C` in Terminal 1 → `npm run dev` again.
- The frontend auto-reloads on frontend file changes; restart it after editing `frontend/.env`.
- Close both terminals when you're done for the day; next session just repeat section 10 (no `npm install` needed again unless packages changed).

---

## 11. Using the app (first time)

Every new user (email or Google) walks the same path:

1. **Register (email + password):** on the opening screen choose **Sign up** → enter your **name**, **email**, and a **password of at least 8 characters**.
2. **Choose a username:** you land on a dedicated screen to pick your **@username**. Rules: **3–30 characters, only letters, numbers and underscores**. The field tells you live whether your name is free; you can't move on until it is.
3. **You're in!** The dashboard shows your contacts, search, settings and profile on the left, and your conversations in the middle.

### Signing in with Google
- Click **Continue with Google** → choose/confirm your account → (first time) the username screen → dashboard.
- One identity per email: if that email was previously registered with a **password**, Google sign-in won't silently open it — instead you'll see *"This email is already registered. Log in with your password instead."* That's intentional security.

### What you can do in the app
- **Start a chat** from the contact search / add contact, then send text, emojis, file attachments (≤10 MB each, up to 5 files — images, PDFs, ZIPs, docs, …), and see delivery ✓ / read ✓✓ receipts live.
- **Live everything:** incoming messages, typing indicators, online status, edits, "delete for everyone" and profile changes (name, @username, photo, bio) arrive in real time — no refresh needed.
- **Presence & privacy:** profile/settings let you toggle **Show online** and **Show last seen** off (you vanish accordingly for everyone), plus **read receipts** and **notification sound** on/off.
- **Contacts:** add/remove people; you can search the user directory of the app (private chats are 1-to-1).
- **Block contact:** a blocked person cannot message you, sees no photo of yours and no presence — enforced on the server, instantly for both sides.
- **Remove chat:** from someone's profile card — clears the conversation and removes the row from your list, but only for you: they stay in your contacts and keep their copy, and their next message brings the chat back automatically.
- **Remove contact:** removes them from your contacts entirely (their copy of the messages is untouched).
- **Edit your profile (✎ Edit profile):** change your **name**, **@username** (same 3–30-character rules; taken usernames are rejected), **bio**, and **profile photo** — including a dedicated *Remove profile picture* button.
- **Blocked contacts manager:** Settings → **Blocked contacts** (shows a count) lists everyone you've blocked, with a one-click **Unblock** per person.
- **Edit / delete for everyone** on any of your messages.
- **Forgot password?** → enter your email → a reset link arrives (valid **1 hour**) — or gets printed in the backend terminal if SMTP is not configured (section 7).

---

## 12. Testing with two users

A chat app needs **two identities** talking to each other. This project ships verified, but knowing how to test two users prevents false alarms.

✅ **Do this:**
- **Windows: normal Chrome + Chrome Incognito** (or two different browsers: e.g. Chrome + Edge), each signed in as a **different account**.
- Both on exactly **`http://localhost:5173`**.
- One test account must register through the app; the other contacts them.

❌ **Never this:** open the app in **two tabs of the same normal browser window**, thinking they're two people. Both tabs share the same login cookie (`connect.sid`) — to the server they are *the same person*, so every "two-user" signal (online status, typing, ticks) looks broken. This exact trap causes most "it only works after refresh" reports. Use normal window + Incognito.

---

## 13. Troubleshooting

| Symptom | Cause & fix |
|---|---|
| Backend prints `Missing required env: ...` and exits | You didn't put `SESSION_SECRET` / `MONGO_URI` in `backend/.env`, or the file isn't saved in the `backend/` folder, or it's named `.env.txt` (Windows: View → Show → File name extensions to catch this). Fix, save, restart. |
| `Failed to start server: ...` right after starting the backend | `MONGO_URI` is wrong: password **not URL-encoded** (`@` → `%40` etc. — section 4 step 7), missing `/chatconnect` database name, or database-user password mistyped. Test in Atlas: **Database → Connect → Drivers** shows a working template. |
| Server hangs at startup, "MongoDB Atlas connected" never appears | Atlas **Network Access** doesn't include your IP — set **ALLOW ACCESS FROM ANYWHERE (0.0.0.0/0)** (section 4 step 6), restart. |
| Frontend loads but everything shows "server error"/"waking up" | The **backend isn't running** (Terminal 1 stopped, or it crashed — look at its console). Restart it, then retry. |
| **Google button → "server error (500). Please try again"** | Almost always one of: (a) the **backend isn't running** while the frontend's dev proxy answers instead — check Terminal 1, restart it; (b) a **stale second backend process** is still bound to port 5000 running old code — on Windows run `taskkill /F /IM node.exe`, verify you start exactly one backend (one `Server listening on :5000` line); (c) **Atlas is restarting / unreachable** mid-request — the app returns a clean "waking up" message and auto-retries: up to 3 attempts (0.8 s, then 1.6 s backoff); (d) you opened the app at an origin **other than** `http://localhost:5173`. |
| Google button → "Google sign-in is not configured yet." | `GOOGLE_CLIENT_ID` is missing/empty in `backend/.env` — add it (section 6), restart the backend. |
| Google sign-in → **"Access blocked"** | Your Google account isn't in the consent screen's **Test users** list (section 6 step 4) — add the exact Gmail address, or publish the app. |
| Google popup auth error: origin not allowed / invalid client | Authorized **JavaScript origins** in the OAuth client don't include `http://localhost:5173` exactly, or `frontend/.env`'s `VITE_GOOGLE_CLIENT_ID` differs from `backend/.env`'s. Both must match, and the address bar must be `http://localhost:5173`. |
| Attachment upload fails | Check the file: ≤ **10 MB** for chat attachments, ≤ **1 MB** for profile photo. If that's not it: Cloudinary keys missing/wrong in `backend/.env`, **or** you missed Cloudinary's **"Allow delivery of PDF and ZIP files"** checkbox (section 5 — Settings → Product Environment Settings → Security) which specifically blocks PDF/ZIP files. Restart the server after fixing env values. |
| "This email is already registered" when signing in with Google | That email has a **password account** — log in with email+password instead (deliberate behavior; accounts are never silently merged). |
| Username always taken / rejections | Username rules: **3–30 chars, letters/numbers/underscore only**. If a fresh DB still reports "taken", you may be pointed at a different database than the running server (double-check the same `MONGO_URI` in `backend/.env`). |
| Nothing is live (no new messages/typing/online status between two windows) | (a) You're testing with **two tabs of the same browser** — use normal + **Incognito** (section 12); (b) the **backend is down/restarting** — see Terminal 1; (c) you edited server code but didn't restart the backend — `Ctrl+C` → `npm run dev` again; (d) a duplicate stale node process holds port 5000 — `taskkill /F /IM node.exe` then start one backend. |
| Port 5000 already in use on your machine | In `backend/.env` set `PORT=5001`, and in `frontend/vite.config.js` change both proxy targets to `http://localhost:5001`; restart both servers. |
| Env value changed but nothing new happens | Env values are read **once at startup** — save the file (make sure it's the right folder), then restart that server. |
| Want a truly fresh start (empty DB) | Stop the backend, then in Atlas: **Browse Collections** → drop the `users`, `messages` and `sessions` collections → restart. Everyone starts over. |

---

## 14. Production build (optional)

For everyday study/personal use the dev servers above are all you need. To create optimized frontend files:

```
cd frontend
npm run build
```

The output goes to `frontend/dist/` (this is what a real web host would serve — the app must then be reachable at the exact origin registered in Google Cloud and matching `CLIENT_URL`). A fully deployed setup (hosting, HTTPS, secure cookies, real domain) is the same app with deployment-specific env values — start with a working local setup first, then deploy.

---

*Everything above was written against this exact codebase — every limit, default and error message quoted comes from the project's own code, so if you follow it exactly, it will work.*
