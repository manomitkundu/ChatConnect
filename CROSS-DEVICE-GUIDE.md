# ChatConnect — Cross-Device Running Guide

**Your setup:** the *exact same project folder copied to both laptops*, **zero code changes**, one shared Atlas database (the same `backend/.env` the folder already contains) — and since 2026-11-05 this setup is **fully live on its own** (Mode A in §7). This guide covers **both supported topologies**: one shared backend (your friend opens only your URL) and each laptop running its own full copy.

**Guide version:** 2026-11-05 — written right after the cross-device readiness audit (FEATURES.md §13) and re-verified the same day after the Atlas fanout-bus build (FEATURES.md §13.5): the serving behavior was live-measured (§13.3), and the two-instance bus was live-measured 12/12 — 133–526 ms cross-instance, zero error lines.

---

## 0. The golden rule — read this first

> **Two supported topologies — both fully live (2026-11-05):**
>
> **Mode B (§3/§4):** ONE backend process serves everyone. Your friend still runs *nothing*: he opens your laptop's URL in a browser.
> **Mode A (§7):** each laptop runs its own full copy of the project against the **same Atlas DB** — realtime crosses between the two backends via the Atlas fanout bus (start steps: §9).

```text
        WHAT TO AVOID (the only one now)     BOTH SUPPORTED MODES — both fully live
┌──────────────────────────────────┐    ┌──────────────────────────────────────┐
│ AVOID — the only thing left:     │    │ Mode B (§3) — ONE shared             │
│ backends pointed at DIFFERENT    │    │ backend; your friend opens           │
│ Atlas databases (two private     │    │ your laptop's URL and the            │
│ worlds: no shared chats,         │    │ whole app is intra-process           │
│ history, contacts or presence    │    │ live for both browsers.              │
│ at all).                         │    │                                      │
│                                  │    │ Mode A (§7/§9) — each laptop         │
│ (Mode A is NOT this: it shares   │    │ runs its own full copy on the        │
│ one DB and, since the fanout     │    │ SAME Atlas DB; every fan-out         │
│ bus of 2026-11-05, it is fully   │    │ crosses the bus to the other         │
│ live — see §7.)                  │    │ copy (measured 0.13-0.53 s).         │
└──────────────────────────────────┘    └──────────────────────────────────────┘
```

**The `localhost` trap (memorize this).** `localhost` always means *"the machine the browser is running on."* On laptop B, `http://localhost:5173` open *his* local files or *his* local backend — never yours. The moment a second device is involved, the URL must contain **your LAN IP** (`http://192.168.x.x:5000`), not `localhost`.

---

## 1. Your two questions — answered exactly

### 1.1 "If I run the project normally on my laptop and my friend runs it on his — will the objective work?"

**Split answer, because the app has two layers:**

| Layer | Both laptops running their own full stack (same folder, same `.env`, same Atlas) | Objective: "same as normal tab + Incognito tab on one laptop" |
|---|---|---|
| **Everything persisted** — register/login/sessions, sending + history + unread, contacts, blocks, profile, password change, account deletion, forgot/reset | ✅ **Works.** All of it reads/writes the shared Atlas `users` / `messages` / `sessions` collections | ✅ |
| **Everything live** — the incoming-message `message:new` ping + notification sound, typing dots (start/stop), delivered (grey double) and read (blue) ticks flipping in real time, edit/delete-for-everyone popping live, block/unblock notices, profile & photo-change broadcasts, online/offline presence + `/presence` snapshot | ✅ **Fully live across the laptops (since 2026-11-05):** every event also crosses the fanout bus between the two backends — measured 0.13–0.53 s on two live instances (§7.5) | ✅ in both modes |

**How the live layer used to go silent — and how the bus fixed it (2026-11-05):**

- **The old constraint (history, kept below as point #1 in §7):** the realtime hub was a single Node process — `backend/src/socket/chat.js` held presence in **RAM Maps**, every user's socket joined the room `user:{id}` inside **this** process (`attachUser`), relays fanned out via `io.to('user:{id}')` only inside it, and REST reached sockets only through `emitToUser`'s cached `io` of the process that answered the request. Sockets never crossed process boundaries — with two backends, B heard none of A's events.
- **The fix — the Atlas fanout bus (FEATURES.md §5.5, backend-only):** every fan-out in `socket/chat.js` (typing ×2, `message:new/delivered/read/edited/deleted`, `emitToUser` notifications, the `user:updated` broadcast, online/offline flips, account kill) ALSO publishes one ephemeral transport document to the shared `events` collection; each backend runs a 300 ms poller that replays the *other* instances' events to its local sockets exactly-once. REST presence reads use the global `presence` collection (`freshPresenceIds()`), so online state is one union across all running instances.
- **Measured on two live instances from this exact folder (`:5000` + `:5001`, same DB):** `message:new` crossed 133–336 ms, typing 68–315 ms, online flips 212–500 ms, drop→offline echo +245 ms with an instant re-affirm, and a same-second 20-message burst arrived exactly once per side ≤526 ms; 12/12 checks, zero error lines (§7.5).
- **Consequence chain today:** A sends → REST persists into the shared Atlas → A's relay rides A's socket **and** the bus → B's process replays it into B's rooms within ~0.2–0.4 s. Same for typing, ticks, presence, notices. Not silent — live.

### 1.2 "Can both laptops use the same port and the same running method on the same network?"

**Yes — and that is easy to confuse.** Ports are **per-machine**: `:5000` on laptop A and `:5000` on laptop B never touch each other; no conflict, ever. The same running method (both `npm run dev` both layers) is also technically fine.

So "can we?" → yes, nothing collides. "Will the *objective* hold?" → **yes, as of 2026-11-05 — in both arrangements:** one shared backend has always met it by construction, and since the fanout bus two full copies on the same Atlas DB meet it too (§7). The only hard constraint left: both copies' `MONGO_URI` must point at the **same** Atlas database — different DBs are the two-worlds failure shown in §0.

---

## 2. Why the one-backend mode is *exact* parity (the concept chapter)

Compare the two situations you care about:

| Ingredient | Normal tab + Incognito tab, one laptop | You (laptop A) + friend (laptop B), shared-backend mode |
|---|---|---|
| Browsers | 2 | 2 |
| Backend processes | **1** | **1** |
| Database | Atlas (1) | Atlas (1, because the folder carries the same `backend/.env`) |
| Session rows | each browser its own row in `sessions` | each browser its own row in `sessions` (shared MongoStore — cross-device seen earlier: password-change wipes *other* devices' rows via that same store, FEATURES.md §6.23/§13) |
| Per-browser state | cookie + `localStorage` (7-day session cookie, theme/sound/privacy toggles, media cache) | identical |
| Realtime | both sockets in `user:{id}` rooms of the one process → everything relays live | identical — that is the point |

The two columns are the same configuration. Nothing about "two laptops" changes the server's view of the world: **the friend's sockets land in the same `user:{id}` rooms as yours**, the same Atlas answers the same queries, and the live features behave exactly as in your two-tab test.

**Mode A parity (added 2026-11-05):** when both laptops run their own full copy instead, delivery is no longer intra-process — it is *replicated*: each backend still does everything above for its own browsers, and every fan-out additionally crosses the bus so each instance replays the others' events into its own `user:{id}` rooms. The table's columns are preserved row for row — database shared (same `.env`), sessions shared (same MongoStore), realtime unified — at one measured cost: cross-instance events arrive in ≈0.13–0.53 s instead of instantly (§7.5). The golden rule thus broadens from "one process" to "one database + one bus".

**What was already shipped and live-verified for this** (FEATURES.md §13.3 — measured 2026-11-05):

| Check against `http://localhost:5000` | Measured result |
|---|---|
| `GET /` | `200` — the real app shell (`<div id="root">`, ChatConnect title), `Cache-Control: no-store` |
| `GET /assets/index-*.css` | `200`, `text/css`, 84,226 bytes (hashed asset served by `express.static`) |
| `GET /api/health` | `200 {"ok":true,"time":"…"}` — API untouched |
| `GET /api/unknown-path` | normal API `404` (**not** the shell — the fallback never swallows `/api`) |
| `GET /socket.io/?EIO=4&transport=polling` | engine.io handshake JSON `0{"sid":…}` (**not** the shell — `/socket.io` excluded) |
| `GET /some/deep/link` | `200` — app shell, `no-store` (deep links survive) |
| startup log | `Serving built frontend from …\frontend\dist` |

Translation: **the backend is a working web server for the app.** Laptop B needs only a browser.

---

## 3. METHOD 1 (recommended): the backend serves the app — your friend just opens a URL

### 3.1 Laptop A (the host) — step by step

Everything here is your normal workflow plus a build and an IP lookup. **No file is changed.**

**Step 0 — prerequisites (once).**
- Node.js installed (the same one you already run the project with — nothing new).
- The project folder intact on laptop A, **including `backend/.env`** (it holds the Atlas URI + secrets; it is a normal visible file, but double-check it made it through your copy).
- Laptop A and laptop B connected to the **same Wi-Fi/router** (a phone hotspot counts as the router — unless stated otherwise, both devices must be on the same one).

> **Copying the folder to a machine that never ran the project (fresh laptop)?** Node modules are not portable-reliable — run the installs once on any fresh machine, in order:
>
> ```powershell
> # on the fresh laptop, inside the copied folder:
> cd backend  ; npm install
> cd frontend ; npm install
> ```
>
> Confirm both `.env` files came through the copy — `backend/.env` (Atlas URI + secrets; **required**) and `frontend/.env` (Google client id; required for Google sign-in). Laptop B never runs the project (Methods 1–2), so installs there are optional — this note is for wherever the project is ever *actually executed*.

**Step 1 — build the frontend once (and after any frontend change).**

```powershell
cd "C:\Users\<you>\...\boogey-minor\frontend"
npm run build
```

Expected output (example from the audit run — your byte sizes/hashes may differ):

```text
vite v5.4.21  building for production...
✓ 133 modules transformed.
dist/index.html                  0.66 kB │ gzip:  0.44 kB
dist/assets/index-B38nJ46T.css  84.23 kB │ gzip: 14.81 kB
dist/assets/index-DRu3NZUz.js   42.65 kB │ gzip: 13.36 kB
dist/assets/index-YmF-LQyA.js  277.76 kB │ gzip: 84.83 kB
✓ built in 1.81s
```

> **Golden habit:** every time you edit frontend source, `npm run build` again before friend-side tests, or laptop B keeps showing the previous version. This is the rebuilt-app discipline; the guide's caching behavior (§8.2) re-pushes it automatically on refresh.

**Step 2 — start the backend.**

```powershell
cd "C:\Users\<you>\...\boogey-minor\backend"
npm run dev
```

Expected console (from the live audit run):

```text
Serving built frontend from C:\Users\<you>\...\boogey-minor\frontend\dist
MongoDB Atlas connected
Realtime bus: poller ready (300 ms)     (Mode A's liveness signal — §7.4)
Mailer: SMTP ready                      (or the "SMTP not configured" fallback line)
Server listening on :5000
```

If `Serving built frontend from …` is missing but the rest appears → the `frontend/dist` folder doesn't exist on laptop A → go back to Step 1.

**Step 3 — sanity-check on laptop A itself.**

Open `http://localhost:5000` in A's own browser. You should see the app **served by the backend** (this URL, at this port, is exactly what laptop B will use).

**Step 4 — allow port 5000 through Windows Firewall (usually one-time).**

- **Easiest:** the first time Windows asks "*Allow Node.js on these networks?*", tick **Private** (your home Wi-Fi) and **Allow access**. Do this while the backend is running.
- Or explicitly, in an **administrator** PowerShell once:

```powershell
netsh advfirewall firewall add rule name="ChatConnect 5000" dir=in action=allow protocol=TCP localport=5000
```

> If A's Wi-Fi is currently marked a "*Public* network" in Windows, the GUI prompt shows that network type — allowing there is equally valid. Forgetting this step is the #1 cause of "friend opens page, spins forever".

**Step 5 — find laptop A's LAN IP.**

```powershell
ipconfig
```

Read the `Wireless LAN adapter Wi-Fi → IPv4 Address` line (e.g. `192.168.1.23`). Keep this console open — laptop B will type this exact address.

**Step 6 — done hosting.** Leave the backend console running. (Laptop A's own `npm run dev` frontend at `http://localhost:5173` can keep running for your local development at the same time — see §3.3.)

### 3.2 Laptop B (your friend) — step by step

**Step 1 — need nothing installed.** No Node, no project copy, no repo. (If you already copied the folder over as a backup: fine — leave it idle; nothing on B may be started for this mode.)

**Step 2 — open the URL.**

```text
http://<A-IP>:5000
```

Example: `http://192.168.1.23:5000`

You will land on the app exactly as laptop A sees it — same login page, same fonts, same flows.

> **The "Not secure" badge is expected** on a plain-HTTP LAN demo. It contains no secret traffic to protect on your own network; session cookies still work because the cookie is `HttpOnly` + `SameSite=Lax` and only becomes `Secure` when `NODE_ENV=production` (which you leave unset — see §8.3). Don't demote this to a public/airport network.

**Step 3 — sign in as the second user.**
- **Google sign-in:** works on B out of the box — the Google button logic and `VITE_GOOGLE_CLIENT_ID` are baked into the *build* laptop A made (check `frontend/.env` on A had it before building; it already does in this project).
- **Email + password:** register a new account or log into an existing one — same Atlas either way.

> **First-visit details you'll see (normal, not bugs):** a brand-new Google signup lands on the **username page** before the dashboard — the standard find-or-create flow (FEATURES.md §6.4); avatar initials appear for anyone without a photo; and the settings toggles start from their defaults on any *new* browser, because they are per-browser state (§13.1).

**Step 4 — chat.** From here on, A and B are two browsers of the same system. Continue with the verification checklist (§5).

### 3.3 Laptop A can keep developing at `:5173` at the same time

`http://localhost:5173` (Vite dev server with hot reload, proxying to the same `:5000`) and `:5000` (the built app everyone else opens) hit the **same backend process**, so A-as-developer and B-as-friend stay perfectly in sync — presence, receipts, everything. Just remember the `localhost` trap: `:5173` from *B's* laptop would try *B's* own Vite (not running → connection refused). B must type A's IP + `:5000` (or Method 2's URL).

---

## 4. METHOD 2 (alternative): your friend opens laptop A's Vite URL

Use when you don't want to (re)build `dist`, or you want B to receive your in-flight frontend edits the moment Vite hot-reloads them.

**On laptop A:**

```powershell
cd "C:\Users\<you>\...\boogey-minor\frontend"
npm run dev -- --host
```

Vite 5 accepts extra args after `--`; `--host` makes the dev server reachable from the LAN. The console will print a **Network** URL — that line is exactly what your friend needs:

```text
  ➜  Local:   http://localhost:5173/
  ➜  Network: http://192.168.1.23:5173/
```

**On laptop B:** open the *Network* URL, e.g. `http://192.168.1.23:5173`.

**Why this still satisfies the golden rule:** laptop B's browser talks only to A's Vite process; A's `vite.config.js` proxies `/api` **and** `/socket.io` to `http://localhost:5000` — and from Vite's point of view, `localhost` is **laptop A**. So REST and the socket connection land in A's one backend. Same process, same parity as Method 1.

- Cookies remain smooth: B's browser origin is `http://<A-IP>:5173`, every call stays same-origin through the proxy — no CORS, no cookie tricks (§8.1).
- Prefer the **IP-based** Network URL (Vite's dev host-check always accepts IP addresses; a *hostname*-style URL like `laptopA.local:5173` may be rejected by the dev server and would require a `vite.config.js` change — which your no-file-changes rule forbids. Stick to IPs).
- The backend on A must be running exactly as in Method 1, Step 2 (this is the whole middle of the system).
- **Firewall note for this method:** laptop B now connects to **port 5173**, so the same allow step covers 5173 too — accept the Node prompt when `npm run dev -- --host` starts, or one admin rule alongside the other:

```powershell
netsh advfirewall firewall add rule name="ChatConnect 5173" dir=in action=allow protocol=TCP localport=5173
```

> **Method 1 vs Method 2 — pick by purpose.** Method 1 = stable demo artifact (built once; what a "release" feels like). Method 2 = live-development convenience (no build step). Both are one-backend modes; **neither requires any file change** on either laptop.

---

## 5. Two-device verification checklist (do this once, in order)

Run with A = your laptop (host, `localhost:5173` or `:5000`) and B = friend's browser. Every line maps to audited evidence in FEATURES.md §13.1.

| # | Action | Expected on the *other* device | Why this proves the objective |
|---|---|---|---|
| 1 | A sends a text to B's account | Message appears **live** — no refresh, notification toast + sound, chat-list unread ticks up | relay `message:new` (FEATURES.md §5.3/§6.11) reached B's browser as a live push — Mode B: intra-process; Mode A: via the bus (≈0.2–0.4 s); never a history refresh |
| 2 | B starts typing | A sees typing dots; stops typing → dots drop | relay `typing:start/stop` (FEATURES.md §6.13) |
| 3 | A opens B's thread, reads the fresh messages | A's ticks turn read-blue **on A's screen**, delivered-grey-double flips on arrival ack | delivered/read relays (FEATURES.md §5.3/§6.12) + REST persistence kept in sync |
| 4 | Edit a message / delete-for-everyone | B sees the new text / the removal live, without reload | relays `message:edited/deleted` (FEATURES.md §6.15/§6.16) |
| 5 | Watch presence | Going online/offline on B flips A's dot within the normal windows; `/presence` 25 s snapshot agrees | presence flips + the global `presence` union read (FEATURES.md §5.2/§4.5/§6.10) — identical on every instance |
| 6 | Change A's profile name or photo | B's card and avatars update live | `user:updated` broadcast via `emitToUser` (`users.js` L97) |
| 7 | Block B from A | B's attempts to message A → immediate 403 red state; visuals degrade per the stripped-fields rules | `user:blocked` notify + REST enforcement (§6.19) |
| 8 | **Bonus (account-wide checks):** change your password from A's Settings | B is **signed out on its next request** (its session row was wiped by the shared store) while A's own session survives | verified path — FEATURES.md §6.23, §13.1 |
| 9 | Refresh both browsers mid-chat | Both keep sessions (7-day cookie), both stay consistent | MongoStore session truth, per-browser cookies |

If #1–#7 pass live, you have *demonstrated* cross-device parity; #8–#9 show the account-wide subsystems behave through the shared store just as the audit promised.

> **Mode A note (both backends running):** every row above is unchanged when B's browser talks to B's own backend instead — the only difference is that live events arrive through the bus (measured 68–526 ms per event type, §7.5) rather than intra-process. Rows #1–#7 verify Mode B end to end; to verify Mode A too, log B in on the second laptop's own copy and repeat rows 1–5 — what used to be process-local is now bus-relayed.

> **Scope note (honesty):** the audit live-verified the *serving* behavior on one machine (§13.3 table). Reaching across two physical machines obviously needs two humans — that is exactly what §5 does on your network, and the troubleshooting map (§6) covers the only realistic failures before those checks ever run.

---

## 6. Troubleshooting matrix (B can't see the app? start at the top)

| Symptom on laptop B | Most likely cause | Fix (on laptop A) |
|---|---|---|
| "This site can't be reached" / page never loads | Firewall blocked inbound :5000 | §3.1 Step 4 — do the netsh rule or accept the Windows prompt (Private network) |
| Same, but only sometimes | **Wrong or changing LAN IP** | Re-run `ipconfig`; DHCP addresses can rotate between sessions — always take the current one |
| Same | Different networks | Both devices on the same Wi-Fi/router; a few "guest" Wi-Fis enable **client isolation** (devices can't see each other) — use your normal home/hotspot network |
| Same while B is on your hotspot from the phone | Both not on the same hotspot | Connect both to the same hotspot (its subnet is its own little LAN) |
| Page loads on A but not B, regardless of IP | Windows network profile quirk | Ensure backend still running (`Server listening on :5000` in console; try `http://localhost:5000/api/health` on A first), then re-test; retry the firewall rule |
| App shell loads but toasts `'Cannot reach the server. Is the backend running on port 5000?'` | Backend exited mid-demo | Restart `npm run dev` in `backend/` on A (friend just refreshes — `no-store` revalidates the shell instantly) |
| Google sign-in button disabled/grey on B | Build was made before `VITE_GOOGLE_CLIENT_ID` existed in `frontend/.env` | Set the env on A, `npm run build` again, refresh B — Google identity is baked at build time (FEATURES.md §2.5 note) |
| B's app "older" than what A sees after your new edits | dist rebuilt... or not | Rebuild after edits (§3.1 Step 1). If still stale: Ctrl+Shift+R — the shell itself is `no-store`, so staleness should be impossible in theory; the hard refresh just rules out any local cache |
| "Port 5000 already in use" on A | A stray `node` from an earlier run | Kill it (`Get-Process node` → `taskkill /PID <pid> /F`) or change `PORT` in `backend/.env` — if you do, friend's URL + firewall rule must use the new port |
| Everything online but random 503 "waking up" | Atlas hiccup on laptop A's connection | Wait a beat when A's internet is unstable — friend's browser is a passenger of A's backend, it never talks to Atlas itself |
| Both laptops DID open their own `npm run dev` ("Backend listening" on both) — but live events still don't arrive on the other laptop | Mode A degraded | Mode A IS supported: BOTH consoles must show `Realtime bus: poller ready (300 ms)` in the boot log; both copies' `MONGO_URI` must be the SAME Atlas DB; both copies must be this current build. Fix whichever is missing and events cross in ≈0.2–0.5 s (§7) — no need to collapse to one backend |

**How to stop the demo cleanly:** in A's consoles, `Ctrl+C` stops the backend (and the frontend dev server too, if it was used). No further cleanup — state lives in Atlas and browser cookies; nothing on laptop B ever ran.

---

## 7. Mode A anatomy — how two full stacks on one database stay live (rewritten 2026-11-05)

Say both laptops copied the folder and each ran backend + frontend against the same Atlas (start-to-finish steps: §9; FEATURES.md §13.4). This is the supported **Mode A** since the fanout-bus build of 2026-11-05. What actually happens:

1. **Two backend processes, one shared DB — that part was never broken.** Both reach Atlas with the same connection string, so every persisted surface (REST, history, session rows) answers from the same data. What used to split the two worlds was only the *live* layer: sockets were process-private (`attachUser` room joins, `io.to('user:{id}')` relays, `emitToUser`'s cached `io`, RAM presence maps) — B heard none of A's socket events while business data stayed whole (the old audit's odd asymmetry, §1.1 history).
2. **The bus makes the live layer cross-process; presence went global in the same commit.** Every fan-out in `socket/chat.js` — typing, `message:new`, delivered/read, edited/deleted, `emitToUser` notices, `user:updated`, online/offline flips — ALSO publishes one ephemeral document to the shared `events` collection; each instance's 300 ms poller replays the *others'* events to its local sockets exactly-once (the originating instance already emitted locally; publications stamped with its own `nodeId` are skipped). Presence: the per-instance RAM Maps stay the *socket* truth, while the `presence` collection (one row per `userId+nodeId`, TTL 120 s, judged fresh ≤45 s) is what `/presence`, `/search`, `/contacts`, `GET /:id` and profile broadcasts read (`freshPresenceIds()`) — online on either instance reads online everywhere, and dropping the last slot triggers one offline broadcast plus a `presence:drop` bus event; any other instance still holding a live slot instantly re-affirms `user:online` (measured re-affirm +0 ms).
3. **The BSON trap is pre-solved (found and fixed in live tests).** The Node driver generates ObjectIds client-side when `_id` is absent — each backend process would stamp its own random machine part, so same-second cross-process inserts could invert `_id` order and be skipped forever by the `_id > cursor` poll read. The publish therefore sends a raw insert command **without `_id`**, letting the shared Atlas assign it on one server clock + counter. Verified with a same-second 20-message cross-process burst: 10/10 + 10/10 delivered exactly once, zero doubles.
4. **What the boot log must show, on BOTH consoles, in order:** `Serving built frontend from …` (when serving the build) → `MongoDB Atlas connected` → **`Realtime bus: poller ready (300 ms)`** ← the Mode A liveness signal: the poller claimed its cursor → `Mailer: SMTP ready` → `Server listening on :PORT`. Start the copies **one at a time** (wait for the first `Server listening` before booting the second) so two boots never race a port. Ports are per-machine, so both copies can keep `:5000` — or the second sets `PORT=5001`.
5. **Measured feel (two instances, same folder, same Atlas):** `message:new` 133–336 ms, typing 68–315 ms, `user:online` flips 212–500 ms, drop→offline echo +245 ms / re-affirm +0 ms, the same-second 20-message burst exactly-once ≤526 ms; 12/12 checks, zero error lines in both server logs (FEATURES.md §5.5/§13.5).
6. **Security kept its head start — and the last gap just closed.** The session store was already cross-machine: `connect-mongo` writes every browser's row into the shared `sessions`, so password-change's other-device sign-out evicted B's login and account deletion 401'd B on its next request (both audit-verified). Deletion now also publishes `user:killed` on the bus: the other instance purges its maps and force-closes that user's sockets, so a deleted account cannot linger online on the far copy either.

**Bottom line (only two breakers left):** the two copies do NOT share one `MONGO_URI` (→ two separate worlds — the §0 AVOID box), or one laptop runs a **stale pre-bus copy** (→ its console prints no `Realtime bus:` line; re-copy or rebuild that backend). Same folder + same `.env` + current code → fully live everywhere.

---

## 8. Networking underpinnings (why each piece works the way it does)

### 8.1 Same-origin: the quiet hero

Everything the frontend requests is a **relative** path — `'/api/…'` in `authService.js` (`const API = '/api/auth'`), `'/api/…'` `fetch` calls across `App.jsx`, and the socket: `io('/', { path: '/socket.io' })` (`socket/socket.js` L91). Because laptop B's page is **served by the same backend it calls**, every request is same-origin:

- cookies ride automatically on XHR (`credentials: 'include'` + same-origin = no CORS games), and
- the Socket.IO connection upgrades on the same host/port — polling first, then `websocket` (engine.io handles both; §13.3 showed the handshake answer JSON, not HTML, so the fallback path can never hijack it).

In Method 2 the same is true one level up: the *Vite proxy* makes `/api` and `/socket.io` same-origin from B's perspective, and the proxy's target `localhost:5000` resolves on **laptop A** — your single backend.

### 8.2 Middleware order = why it is safe to serve the app from the API server

The audit-wired chain in `backend/src/index.js` (FEATURES.md §2):

```text
cors → json/urlencoded → session → /api/auth · /api/users · /api/messages · /api/upload
     → GET /api/health
     → [only if frontend/dist exists]  express.static(dist, { index: false })
                                       → SPA fallback (GET/HEAD except /api and /socket.io → index.html, no-store)
     → JSON error handler
```

Read it as a gate sequence: API paths match first and never see static serving; real hashed assets are answered by `express.static`; anything else that is a browser-navigation (`GET /`, deep links) receives the app shell with `Cache-Control: no-store` — meaning laptops always revalidate the shell on reload, so **a fresh build propagates just by refreshing B**; and if `dist` is missing, the whole block is inert (your dev `Vite→:5000` workflow on A unchanged).

### 8.3 The session cookie (why friend stays logged in, and why http:// is okay today)

`backend/src/config/session.js`: `connect.sid`, `HttpOnly`, `SameSite=Lax`, 7-day `maxAge`, and `secure: process.env.NODE_ENV === 'production'`.

- `HttpOnly` → JavaScript can't read it (XSS-surfaces stay unattractive).
- `SameSite=Lax` → sent on same-site navigations + same-origin XHR — exactly our shapes (B's browser is the same site as the backend it calls; never cross-site during the demo).
- `secure:false` while `NODE_ENV` is unset → cookies work over plain `http://` on the LAN. **Leave `NODE_ENV` unset on laptop A;** flipping it to production would demand HTTPS and silently log everyone out.
- Each browser owns its row (cookie isn't transferable) → B logging out or being password-kicked never touches A's login — except the deliberate account-wide cases (§6.22/§6.23 of FEATURES.md).

### 8.4 Where `cors()` actually matters

On `:5000`-served pages — nothing to protect (same origin). CORS exists for the **development** path: laptop A's Vite dev page (origin `http://localhost:5173`) talks to `:5000` only through its own proxy in day-to-day use — but Socket.IO's direct connection and any env-flavoured variant rely on `CLIENT_URL` + `credentials: true` (`index.js` L29–34, L61–66). You keep the default; if you ever switch B to a *Vite-on-B-into-A-backend* scheme, that's a CORS/cookie redesign — out of scope, and unnecessary given Methods 1–2.

### 8.5 "Should we use HTTPS for the demo?"

Not needed for the objective: the threat surface is your own LAN, the cookie isn't `Secure` (so it works over http), and Atlas already encrypts its own traffic (the backend's connection). Going public/over-the-internet someday → that's a deployment concern (HTTPS termination, `NODE_ENV=production`, `CLIENT_URL`, `VITE_*` rebuild) — FEATURES.md §9's production-notes territory, beyond this guide's local-demo aim.

### 8.6 Session lifecycle across the demo (refresh, restart, sleep)

**B refreshes mid-chat.** The 7-day cookie revalidates → the fail-closed `/api/auth/me` check repaints the dashboard (FEATURES.md §6.5) → the lazy socket reconnects and re-`identify`s → presence flips back online within the normal windows, and the 25 s `/presence` snapshot patches any missed event. Unread counts stay truthful because read-state is persisted server-side, not held in the browser.

**A's backend restarts (Ctrl+C → `npm run dev` again).** B's socket dies but the browser page survives: socket.io auto-reconnects with backoff, B keeps browsing history from Atlas, and live features resume the moment the new process re-attaches both browsers to their rooms. Same for B's tab after a network blip — reconnects on its own; no data was lost either way (Mongo is the source of truth, not the process).

**Laptop A sleeps or Wi-Fi drops.** B's page keeps rendering (it's already loaded) but every new request/socket action stalls until A resumes hosting — surfaced honestly as the `'Cannot reach the server. Is the backend running on port 5000?'` toast on attempted actions. That's A not being hostable, not a code fault; wake A and continue.

**A third device wants in?** Same rules, zero changes: open `http://<A-IP>:5000`, own cookie, own session row, live inside the same process fanout. Three browsers, one backend — still the golden rule.

---

## 9. Command cheatsheet (copy/paste)

**Laptop A — host (once per session):**

```powershell
# 1) build the app that gets served to everyone   (frontend folder)
cd <project>\frontend ; npm run build

# 2) start the shared backend                     (backend folder)
cd <project>\backend  ; npm run dev            # wait for "Serving built frontend from …" + "listening on :5000"

# 3) "+" firewall: allow Node when Windows asks (or, admin):
netsh advfirewall firewall add rule name="ChatConnect 5000" dir=in action=allow protocol=TCP localport=5000

# 4) your shareable URL:
ipconfig                                        # Wireless LAN adapter Wi-Fi → IPv4 Address
#        share:  http://<IPv4>:5000             (Method 1)
# alt     share:  http://<IPv4>:5173            (Method 2 — run `npm run dev -- --host` in frontend instead of nothing else)
```

**Laptop B — friend (every time, browsers only):**

```text
1. Connect to the same Wi-Fi as laptop A.
2. Open ►  http://<A-IPv4>:5000        (Method 1 — recommended)
      or ►  http://<A-IPv4>:5173        (Method 2 — only when A is running Vite --host)
3. Sign in (Google or email/password) — from the SAME shared Atlas.
4. Chat. That's the whole thing.
```

**Mode A — each laptop runs its own full copy (both consoles):**

```powershell
# === the same folder on BOTH laptops, same backend/.env (= one Atlas DB) ===
# on EACH laptop, inside its own copy:
cd <project>\backend ; npm run dev
# Boot them ONE AT A TIME: laptop B's copy starts only after laptop A printed
# "Server listening on :5000". BOTH consoles must show, in this order:
#   Serving built frontend from ...      (only if that copy serves the build)
#   MongoDB Atlas connected
#   Realtime bus: poller ready (300 ms)  <- the Mode A liveness signal!
#   Mailer: SMTP ready
#   Server listening on :5000            (same port on both is fine - ports
#                                         are per-machine, they never collide)
# a second port on either laptop, if wanted:  $env:PORT = "5001"   (then npm run dev)
# then log in the SECOND user on laptop B's copy and chat both ways (§7).
```

**Everyone, whenever direction changes:**

```text
- "localhost" URLs are laptop-local. Across devices, ALWAYS the IP form.
- Mode B: one live backend between browsers. Mode A also works since 2026-11-05 (§7): both copies on the SAME Atlas DB — and BOTH consoles must print `Realtime bus: poller ready (300 ms)`.
- Frontend changed? `npm run build` on A before the next cross-device check.
```

---

## 10. Going deeper

- **FEATURES.md §13** — the readiness audit this guide is built on: per-surface state-owner table (§13.1), the once-process-local realtime constraint and how BOTH topologies resolve it (§13.2), the serving change as shipped (§13.3), the compact runbook (§13.4), and the **built** Atlas fanout bus with the measured cross-instance numbers (§13.5).
- **FEATURES.md §5.3 / §6.10 / §6.19 / §6.22 / §6.23** — split model, presence, block, deletion, password change — the exact features whose live/cross-device behavior you verified in §5 here.
- **README** — day-to-day single-laptop setup (it stays untouched by this guide; nothing in it conflicts).
- **Guide §11 (below)** — the complete backend before → after record: what the cross-device work changed, file by file, and what deliberately stayed untouched.

---

## 11. Backend before & after the cross-device work — the exact delta (added 2026-11-05)

Everything above described how the two devices behave; this chapter is the closed record of **what the backend itself was, what changed, and what it is now** — the audit's findings (FEATURES.md §13.1–§13.2), the serving change (§13.3), and the fanout-bus build (§13.5) condensed into one file-by-file delta. Every claim is drawn from this exact codebase; nothing here is a to-do — it is the as-built history.

### 11.1 Backend BEFORE the cross-device work (the original single-process architecture)

**Process & server model**
- Exactly **one Node process**: `backend/src/index.js` wired Express (CORS → JSON/urlencoded → session → the four `/api` routers → `/api/health` → JSON error catch-all) and created **one `http.Server`**; Socket.IO was attached to that same server (`new Server(httpServer, …)`) with the session middleware run over every socket handshake.
- **API-only server.** No static serving existed: the built `frontend/dist` was never read by the backend — `GET /` answered no app shell — and the app's browsers lived only at the Vite dev server (`:5173`), which proxies `/api` and `/socket.io` to `:5000`. (Serving the built app from the backend — §3.1 — is itself the first of the cross-device changes.)
- **Boot console (3 lines):** `MongoDB Atlas connected` → `Mailer: SMTP ready` → `Server listening on :5000`.

**Database footprint — three collections**
- `users`, `messages` (Mongoose models) and `sessions` (`express-session` + `connect-mongo`). No `events`, no `presence` — those collections did not exist because the code that creates them did not exist.
- The session store was already Atlas-backed from day one: sessions, password-change's other-device sign-out and deletion's next-request 401 always worked database-wide, even across processes — the one subsystem that never needed this work.

**Realtime internals (`backend/src/socket/chat.js`) — every fan-out process-private**
- Presence was RAM: `onlineUsers` (userId → Set of socketIds) plus a `lastPingAt` heartbeat map (~25 s client pings); rooms `user:{id}`; `attachUser` refreshed the RAM heartbeat on attach but stamped **no global row**; the first-socket `user:online` went out as a local `socket.broadcast.emit`.
- The seven relays (`typing:start/stop`, `message:new`, `message:delivered/read/edited/deleted`) were `io.to('user:{id}')` emits inside **this** process only (`message:new` was already relay-only: REST persists, the socket layer only told the other browser).
- REST reached sockets only through `emitToUser()`'s cached `io` — local-only. `broadcastProfileUpdate()` already lived in `routes/users.js` (with `routes/upload.js` calling it for photo changes) — the same call chain as today; only its *reach* was different.
- Presence reads were that process's RAM map: all five `routes/users.js` sites (`/presence`, `/search`, `/contacts`, `GET /:id`, `broadcastProfileUpdate`) derived `online` from `isOnline()` — a backend literally could not see another process's sockets.
- The ghost sweeper (every 30 s, stale > 45 s) and the self-hide handler (the `Show online OFF` toggle) did their work in RAM and stamped `lastSeenAt` — nothing was mirrored anywhere.
- The per-attach `showOnline` DB read (`visibilityOf`) already existed and is unchanged by this work.
- Account deletion's force-offline (`forceOfflineUser`, already called from `routes/auth.js`) force-closed sockets **first** and purged the maps afterwards, in-process only: on another copy of the app the deleted account's browser could linger as online until its own actions failed.

**Consequence (the pre-bus failure, story kept in §1.1's history):** two own copies shared Atlas and shared sessions but split the live layer — messages arrived as history with no ping on the other laptop, and typing, ticks, notices, presence and deletion were each only half-visible. One backend process with any number of browsers was already perfect.

### 11.2 What was changed, step by step (file by file)

1. **`backend/src/index.js` — the backend serves the app (the audit's §13.3 change, made before the bus).** When `frontend/dist/index.html` exists, a block after `/api/health` adds `express.static(dist, { index: false })` plus an SPA fallback for every non-API, non-socket GET/HEAD → `index.html` with `Cache-Control: no-store`. No `.env` change and nothing else moved; it verified against the six serving checks in §2 above. Console effect: the module-load line `Serving built frontend from …` becomes the **first** boot line (before `MongoDB Atlas connected`).
2. **NEW `backend/src/socket/bus.js` (182 lines, zero new dependencies, imported only by `chat.js`).** Pure transport:
   - a per-boot `nodeId` (crypto UUID) so instances never replay their own publications;
   - one ephemeral document per fan-out into the shared `events` collection, inserted as a **raw command without `_id`** so the shared MongoDB server (one clock, one counter) assigns the ObjectId — `_id` order equals true insertion order across all writer processes, which is exactly what the `_id > cursor` poll needs to stay lossless across processes;
   - four publishers (`publishRelay`, `publishBroadcast`, `publishPresenceDrop`, `publishUserKilled`) — fire-and-forget, never throwing, publish errors logged once (throttled), fail-open by contract: a dead bus costs only the cross-instance echo, never the local emit;
   - `startBus(deliver)`: a 300 ms poller reading `_id > cursor` (batch ≤ 500), skipping docs stamped with its own `nodeId`, with the boot cursor set to the newest existing `_id` so pre-boot leftovers are never replayed;
   - a best-effort TTL index `{ ts: 1, expireAfterSeconds: 120 }` so transport docs self-delete; the poller starts before Atlas connects, skips ticks until the connection is ready, and its first ready tick prints `Realtime bus: poller ready (300 ms)`.
3. **`backend/src/socket/chat.js` — hybrid publish + the global presence layer.**
   - *Wiring:* `registerChatHandlers` now calls `startBus(busDeliver)` next to its existing sweeper start; `busDeliver` replays four doc types — `emit` into the named local rooms, `broadcast` as an io-wide echo, `presence:drop` (purge one socket slot and, wherever a live slot remains, **re-affirm `user:online`** locally and via the bus), `user:killed` (purge-first teardown of a deleted account).
   - *Publish call sites added next to the unchanged local emits:* all seven relays, `emitToUser`, the attach/detach `user:online`/`user:offline` flips, the ghost sweeper (broadcast + whole-slot `presence:drop` + `markGone`), the self-hide handler (the same trio), and `ping` (now also re-stamps the global row, throttled).
   - *The presence-collection layer (new):* `markVisible` / `markGone` / `markAllGone` / `freshPresenceIds()` over the no-model `presence` collection on the shared connection — unique index `{ userId, nodeId }` + TTL `{ seenAt: 1, 120 s }`; a row counts as "globally online" while ≤ 45 s old; re-stamps are throttled to ≥ 20 s so client pings never hammer the DB; every write is fire-and-forget, so presence can never break messaging.
   - *`forceOfflineUser` re-ordered to purge-first* (the force-close's own disconnect handlers then find nothing to delete — no duplicate `user:offline`), plus `markAllGone` + `publishUserKilled` so every other instance performs the same teardown.
   - `isOnline` / `getOnlineUserIds` remain exported for single-process compatibility, but no route calls them anymore.
4. **`backend/src/routes/users.js` — global presence reads.** The import becomes `{ freshPresenceIds, emitToUser }` and all five `isOnline()` sites switch to `await freshPresenceIds(...)` — `/presence`, `/search`, `/contacts`, `GET /:id` and `broadcastProfileUpdate` now report what *every* instance sees, not just their own process.
5. **Net file delta:** the serving change (item 1) modified exactly one file (`index.js`); the bus build modified exactly two (`socket/chat.js`, `routes/users.js`) and added one (`socket/bus.js`). Everything else — `routes/auth.js` (which keeps calling the same `forceOfflineUser` it already used), `routes/messages.js`, `config/*`, the models, scripts, `.env` requirements, and the whole `frontend/` — untouched.

### 11.3 Backend AFTER (the current architecture — friendly to N instances)

- Per instance the kernel is the same Express + Socket.IO on ONE HTTP server with the same middleware order, plus the serving block when a build exists — and now **any number of copies** may run against the same Atlas DB (§7): each boots its own poller and the copies stay realtime-consistent.
- **Boot console — before vs after:**

```text
   BEFORE — the original, API-only server         AFTER — the current backend (five lines)
MongoDB Atlas connected                           Serving built frontend from …     (first line; only when dist exists)
Mailer: SMTP ready                                MongoDB Atlas connected
Server listening on :5000                         Realtime bus: poller ready (300 ms)  <- the poller claims its cursor
                                                  Mailer: SMTP ready
                                                  Server listening on :5000
```

- **Five collections:** the three schema'd ones untouched, plus two schema-less realtime ones — `events` (transport docs `{ type, event?, rooms?, payload?, userId?, socketId?, nodeId, ts }`, TTL 120 s) and `presence` (one row per `userId+nodeId` holding `visible` and `seenAt`, TTL 120 s). Both are created lazily by the running backend; neither has a Mongoose model; both are disposable by design.
- **Hybrid delivery:** the origin always emits locally at the call site (instant, unchanged) AND publishes one transport doc; the other instances replay within ~300 ms of a poller tick. Measured end-to-end across two instances of this exact folder: messages 133–336 ms, typing 68–315 ms, online flips 212–500 ms, drop → offline echo +245 ms with an instant re-affirm, and a same-second 20-message burst delivered exactly once (≤ 526 ms), 12/12 checks — details in §7.5. Presence is one global union (`freshPresenceIds()`) so REST agrees on every instance, and account deletion fans out `user:killed` so no copy can keep a dead account online.

### 11.4 What did NOT change (the invariants)

- **Zero frontend changes** — not one file in `frontend/`; the guide's Methods 1–2 are byte-identical to before.
- **Zero new dependencies, zero new env vars** — `package.json` untouched; both new collections live on the shared connection with hardcoded constants (poll 300 ms; `events` TTL 120 s; presence fresh ≤ 45 s, re-stamp ≥ 20 s apart, TTL 120 s).
- Same event names and payload shapes; same REST paths and behavior (only presence is now *globally* correct); same `lastSeenAt` semantics; sweeper and heartbeat timings identical (30 s sweep / 45 s stale / ~25 s ping).
- Models, `config/db.js`, `config/mailer.js`, `config/session.js` and the `.env` requirements — all unchanged; and no migration is ever needed, because both new collections are created lazily and are disposable.

### 11.5 Verify the delta yourself

1. Console: the 3-line boot is gone; every instance must print the 5-line boot ending with **`Realtime bus: poller ready (300 ms)`**.
2. `GET /` on the backend URL now answers the app shell (after `npm run build` in `frontend/`) — before the serving change it answered none.
3. Atlas shows `presence` rows while sessions are live, and `events` docs only briefly (TTL 120 s) around fan-outs.
4. Two copies on one DB: send a message and watch it ping the other laptop in ≲ 0.5 s — the one check that used to fail in §1.1 and now passes (§7.5).

---

*Everything in this guide was written against this exact codebase as of 2026-11-05. One update since the audit: the **backend** gained the Atlas fanout bus (`socket/bus.js` + the publishes and global `presence` layer in `socket/chat.js` + global presence reads in `routes/users.js`) — backend-only, no new dependencies, **no frontend file changed** — and that is exactly what makes Mode A (§7) fully live, re-verified afterwards 12/12. Everything else stands as written: the serving behavior, session handling, proxy and cookie behavior are untouched.*
