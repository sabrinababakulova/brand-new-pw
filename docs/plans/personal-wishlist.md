# Personal Wishlist Implementation Plan (superseded)

**Historical design only.** Browser owner management was superseded by `telegram-only-wishlist.md`: gifts are published only through @material_gowrl_bot; the website is public view/reserve/cancel only.

> **For Hermes:** Use subagent-driven-development to implement and review the independent backend, UI and deployment tasks.

**Goal:** Add Sabrina's personal `/wishlist`, with a homepage gift icon, owner-only management, and durable visitor reservations, styled like the current pink/lavender WIP.

**Architecture:** Keep the existing maintenance gate and static, content-versioned asset pipeline. Serve a new static `wishlist.html` for `/wishlist` and `/wishlist/manage`; proxy only `/wishlist/api/` to a separate loopback Node service. Persist data outside the repository in a restricted SQLite directory. Do not expose the original portfolio, change its auth scaffold, restart its application, or remove the bubble/performance work.

**Tech stack:** Existing HTML/CSS/ES modules, Node 22.22 built-in HTTP/SQLite/crypto, systemd, nginx. No third-party service credentials or new global dependencies.

## Confirmed scope
- Reference: Ohmywishes. Personal list only: Sabrina manages, visitors view/reserve.
- Wish fields: title, description, product URL, optional HTTPS image, optional price/currency, category, priority, fulfilled state.
- Public filters/search/sort, product links, share/copy list link, useful empty/loading/error states.
- Visitors can reserve an available item, cannot double-book, and can cancel only their own reservation using a private HttpOnly browser cookie. Reservations expire after 30 days. No visitor name/email collection.
- Owner can add/edit/delete, mark received, clear a reservation, log in/out. Owner responses conceal reservation states to preserve surprises; this is UI/API behavior, not a claim that a server owner cannot inspect storage.
- Owner chooses a password in their browser using a private, expiring, single-use setup fragment. Never send a password through chat or put secrets in source/public assets. No public sign-up or multi-user social platform.
- Production starts with an empty list; test wishes stay in isolated test databases.

## HTTP contract
Base `/wishlist/api`. JSON mutation body and matching Origin required. All API responses no-store. Error envelope `{error:string}`.
- `GET /session` -> `{owner:boolean,setupRequired:boolean}`.
- `POST /setup` `{token,password}` -> `{owner:true}` + owner session cookie. One use, 24-hour bootstrap TTL.
- `POST /login` `{password}` -> `{owner:true}` + cookie.
- `POST /logout` `{}` -> 204 + expire session cookie.
- `GET /items` -> `{items:Wish[]}`. Each Wish: `{id,title,description,url,imageUrl,price,currency,category,priority,fulfilled,reservation}`. `price` is nullable major-unit number (up to two decimals); `priority` boolean; `reservation` is `available|reserved|mine|hidden` (hidden for owner).
- `POST /items` owner -> 201 `{item:Wish}`. Title required; optional strings default empty; price null, currency USD, priority/fulfilled false.
- `PATCH /items/:id` owner partial Wish fields -> `{item:Wish}`.
- `DELETE /items/:id` owner -> 204.
- `POST /items/:id/reserve` visitor `{}` -> `{reservation:'mine'}` + visitor cookie when new; owner disallowed. Conflict -> 409.
- `DELETE /items/:id/reservation` -> 204 for matching visitor; owner may clear without seeing whether reserved. Other visitor ->403.
- `GET /health` -> `{ok:true}`.

## Task 1 — Durable, protected API (independent implementer)
Create `wishlist-server/server.mjs`, `wishlist-server/server.test.mjs`, `wishlist-server/package.json`, `wishlist-server/README.md`.
Expose `createWishlistServer({dbPath,origin,bootstrapToken,bootstrapExpiresAt,now,secureCookies})` returning `{server,close}` for isolated HTTP tests; production CLI listens on `127.0.0.1`, port3086 from env.
Use SQLite prepared statements/WAL, atomic reservation updates, password scrypt (async), random hashed session/visitor/bootstrap tokens, expiry, HttpOnly/SameSite cookies scoped `/wishlist`, Secure on HTTPS. No raw tokens/passwords in API responses or logs. Validate lengths/prices/HTTPS URLs, no remote metadata fetches. Reject oversized bodies, cross-origin or missing-Origin mutations; rate limit login/setup and reservations with bounded maps. Production runtime env: `WISHLIST_DATA_DIR`, `WISHLIST_ORIGIN`, `WISHLIST_PORT`. Generate initial bootstrap token privately into `owner-setup.json` in the data directory, mode0600, with URL fragment `/wishlist/manage#setup=...`; persist only its hash in DB; never print it; remove file after successful setup.
TDD slices: unauthorized CRUD -> setup/login -> validated CRUD -> reservation conflict/cancellation -> expiry/restart durability -> CSRF/rate/error cases. Run `npm --prefix wishlist-server test`; show actual RED/GREEN.

## Task 2 — Wishlist UI (independent implementer)
Create `maintenance/wishlist.html`, `wishlist.css`, `wishlist.js`, `wishlist-model.js`, `wishlist-model.test.js` only.
Reuse existing fonts/palette, soft circular controls, glass cards, subtle bubble background (same canvas/scene-loader), responsive 320px layout and reduced motion. Do not copy reference branding/assets/code.
Static HTML includes header home link, share button, title/description, filters, live status, gift grid, and native dialogs for gift form/auth/delete/reserve. `/wishlist/manage` shows owner controls only after authenticated session. Login/setup password is submitted directly to own API; clear setup fragment immediately after reading it; no password/token in localStorage. Public management link is okay; security is server-side. Do not claim reservation identity to owner. Use textContent/DOM, never inject user-provided HTML. External links noopener/noreferrer; images lazy with no-referrer. API calls use credentials same-origin. Implement all HTTP contract actions, refresh on conflicts, polite errors, keyboard focus/dialog labeling and no fake gifts. Node tests for form/model helpers/validation/filter/sort; no dependencies needed by standalone clean tests. Do not change index/build/server/nginx files.

## Task 3 — Static build and navigation (parent)
TDD-update `maintenance/build.mjs`/`build.test.js` to package `wishlist.html` plus new UI assets; release hashes still cover assets, not HTML-only changes. Existing pages/licenses/source symlink protections remain. Add gift icon to existing homepage navigation; adapt phone layout for seven buttons without shrinking below44px. Update social-link tests to preserve six exact existing links and same-tab `/wishlist`. Run all maintenance and original app tests.

## Task 4 — Deployment and review (parent)
Install API source under `/opt/sabrina-wishlist`, restricted data `/var/lib/sabrina-wishlist`, dedicated unprivileged user/service `sabrina-wishlist.service`; bind loopback3086, systemd hardening, no app rebuild/restart. Add explicit nginx locations for `/wishlist`, `/wishlist/`, `/wishlist/manage`, and `/wishlist/api/`; keep all other old URLs gated. JSON body limit32k, overwrite real-client forwarding header, no caching, preserve security headers. Deploy static release before both HTML pages, keep rollback backups durably. Review spec compliance, then independent security/quality for API/UI/deploy. Never publish until blockers are fixed.

## Acceptance
- Real isolated API tests including restart/cross-client race/unauthorized owner mutation, CSRF, bad URLs, setup replay and reservation cancellation.
- Browser real guest/owner journeys with isolated synthetic database only. Do not enter real-owner passwords through browser automation.
- Public production page contains no test items. `/wishlist` accessible from real gift icon; home/back/share/filter/error/empty states work at320/375/desktop. All old links/background/performance policies intact.
- Public API cannot manage items; new service active and loopback-only; data not publicly served or committed; owner setup delivered privately, never in tools/logs/Git.
- All deployed bytes/routes/headers read back. Commit only scoped files, push and verify remote SHA.
