# Portfolio maintenance gate

The live domain serves a standalone WIP page and a personal wishlist. The portfolio application,
source files, build, and running `brand-new-pw.service` remain unchanged.

## Standalone quick start

This folder is independent of the portfolio app. No npm install or app build is
required: the exact Three.js modules and fonts used by the live page are vendored.
From the repository root:

```sh
npm --prefix maintenance test
npm --prefix maintenance run build
npm --prefix maintenance run serve
```

The preview listens on `127.0.0.1:8080`. Build output is `maintenance/.site/`
(ignored by Git) with `index.html`, `wishlist.html` and versioned `/_wip/` assets.
The basic static preview is for the WIP page; wishlist clean URLs and reservations
require the explicit nginx routes and API service described below.
Deploy that output only to the separate maintenance web root; do not replace the
portfolio's `src/`, `public/`, or app build. The original nginx proxy must already
be gated as described below. Publishing this folder alone does not enable the gate.

`vendor/three-LICENSE.txt` contains the Three.js MIT license;
`vendor/SpaceGrotesk-OFL.txt` contains the font license. The packager includes both
licenses with the served assets. Earlier animation versions are retained as source,
but only the current contact-pull design is packaged.

## Files

- Editable page source: this directory (`maintenance/`).
- Public deployment: `/var/www/sabrina-wip/index.html`, `wishlist.html`, and versioned assets under `/var/www/sabrina-wip/_wip/<release>/`.
- Only `/_wip/` serves static assets. `/wishlist` serves the public wishlist;
  legacy `/wishlist/manage` redirects there. `/wishlist/api/` reaches its separate
  loopback API. All other URLs return the WIP
  document, including old portfolio routes/assets. The portfolio HTML is not sent.
- Local Three.js modules: copied from the existing installed `three/build/` directory.
- Fonts: self-hosted Space Grotesk (Google Fonts; SIL Open Font License).
- TLS, redirects, and the existing nginx security headers remain in place.
- The original app listens only on `127.0.0.1:3000`.

## Update the placeholder

Copy the complete tested `maintenance/.site/_wip/<release>/` directory to the matching
public asset path first, then publish both generated HTML pages. Retain previous releases and
legacy assets for already-open tabs and rollback. The generated release ID is derived
from public asset contents; every HTML, CSS and JavaScript asset URL is rewritten to
that release path. HTML-only link/text edits do not invalidate unchanged assets.

The `scene-loader.js` entrypoint waits for observed first contentful paint where
paint timing is supported, then two animation frames and idle time (with a 500ms
timeout), before importing the scene. Browsers without paint timing use the two-frame
fallback. Hidden tabs wait until visible.
The earlier `style.css`/`scene.js` and `bubblegum.js`/`gum-physics.js` designs are
preserved but no longer loaded. The current Three.js scene uses gently floating,
physical-material spheres, a procedural studio environment, and a light pink/purple
palette. Social icons have accessible names; Telegram opens the channel. The motion
control is keyboard-focusable but visually hidden until focused; Space also toggles
motion when the body is focused. No app build or restart is needed.

## Compression and cache policy

`nginx-performance.conf` is an explicit server-context snippet, not a public asset.
Install it as `/etc/nginx/snippets/sabrina-wip-performance.conf` and replace the old
`location ^~ /_wip/` block in this domain's HTTPS server with:

```nginx
include /etc/nginx/snippets/sabrina-wip-performance.conf;
```

Back up the active config before editing, validate with `nginx -t`, then reload nginx.
Do not add this snippet globally or to the original app/other domains.

- HTML, deep links, legacy assets and missing files keep `Cache-Control: no-store`.
- Existing content-versioned assets get one-year immutable caching; missing versioned
  assets use an uncached named-location fallback rather than caching a 404.
- JavaScript, CSS, JSON and SVG responses support gzip with `Vary: Accept-Encoding`.
- Security headers are retained explicitly in the nested cached-asset location.
- Full-coverage WOFF2 conversions of the original fonts are preloaded from HTML;
  the original TTF source files and font OFL license are preserved.
- The bubble geometry, materials, idle motion and interaction solver are unchanged.

For rollback, restore the previous HTML and nginx configuration, validate and reload.
Keep previous release directories available: immutable URLs must never be repurposed
for different content or removed while clients may still reference them.

## Contact interaction and acceptance tests

The scene contains 24 bubbles. Desktop anchors span the entire viewport, with
bubbles in the left, center and right thirds even on ultrawide screens. The original
phone positions and gentle material behavior are preserved, with smaller bubbles
added around them. Layout is defined in
`gum-layout.js`; desktop positions are viewport-relative, not a right-shifted group.
A cursor contact locks one material patch; the
bubble's center freezes at its current floating position through contact and
elastic recovery; the opposite cap stays anchored relative to that center. Hover motion is intentionally
weak (16% input gain, capped at 0.12 radius), and pressing is only slightly firmer
(24% input gain, capped at 0.22 radius). A smooth saturation curve adds resistance
as the pull gets longer. Pressure acts inward along the rest-position radial
normal approximation, rather than always pushing along the camera axis. Moving
away without pressing releases the contact.

The mesh uses a local shoulder correction to approximately preserve its original
closed volume while leaving the contact tip and far cap unchanged. It does not
inflate to make a stretched tail. Unit tests require volume error under 1%, finite
coordinates and no folded triangles across sampled contact directions. This is a
bounded visual elasticity model, not a full material-science simulation.

Exponential viscous following uses real elapsed time, not impulse kicks. Release
monotonically restores base vertices. Normals and bounds update after deformation;
geometry only updates during contact changes. Smaller bubbles use fewer mesh segments. Horizontal
touch gestures remain usable alongside native vertical scrolling and pinch zoom.

Idle motion is defined in `gum-idle.js`. Each bubble follows its own slow XY path,
with roughly 27–33 second horizontal and 35–38 second vertical periods. Offset is
bounded to 15% of its radius, with no rotation, depth movement, scaling or changes
to the surface solver. A bubble's clock stops during contact and while the skin
returns to rest, so it never slides under the pointer or snaps back on release.
Pause, reduced-motion preference and hidden tabs stop the animation; resuming
continues the existing phase without catching up on elapsed wall-clock time.
An enabled idle scene renders at the existing capped frame cadence; idle frames
do not rebuild geometry or normals. Reduced motion cannot be overridden by Resume.

Run `npm --prefix maintenance test` (current contact/material suites plus legacy
physics tests). For browser acceptance, serve an isolated build and append
`?verify-gum` for read-only `window.__gumInspector.snapshot()` measurements. Use
actual pointer events. Verify 24 bubbles, directional response/reversal, hover
weaker than press, capped strain, volumeRatio within 1% of 1, finite normals, fixed
centers, unchanged far cap, monotonic release, touch, links and reduced motion.
Do not require 1:1 cursor tracking: the reduced response is intentional.
Preserve JSON measurements and compare desktop/mobile screenshots.
Compare idle snapshots several seconds apart: all unhandled bubbles should move
slowly near their layout anchors. Freeze tests must compare each handled bubble's
center to its position at contact start, not to the original layout anchor. Also
check that unrelated bubbles keep floating, pause/reduced motion freeze all
centers, and release eventually resumes from the held position without a jump.
Ignore social links/controls and release on pointercancel, blur, resize, visibility
loss and reduced-motion changes. Keep the original portfolio and TLS gate intact.

## Personal wishlist — Telegram publishing only

The homepage gift icon opens `/wishlist` in the same tab, preserving all six
profile links and the existing pink/lavender style. The website has **no gift
creation, editing, account, login or setup interface**. Legacy management URLs
redirect to the public list and old browser management API routes return404.
The wishlist page has the heading `sabrina's wishlist`, followed by the wish cards
and their shop/reservation actions. When there are no active wishes, a visible
“No wishes yet.” empty state appears. No introductory copy, footer, search,
filters, sorting or sharing UI. Loading/success announcements stay screen-reader-only.

To publish, Sabrina privately messages **@material_gowrl_bot**:
- Send the wish name/details as a plain text message; photos and links are optional.
- Optionally include an HTTPS shop link, or send a photo with the details in its caption.
- A photo without a caption waits up to24 hours for the next text message. Wait for photo confirmation first; an explicit reply to the photo also works.
- Empty messages and bot commands such as `/start` are not published as wishes.

Only the configured numeric owner/private-chat identity may publish. Existing
non-wishlist bot conversations keep their original routing. Telegram message IDs
are deduplicated durably, so transport retries do not duplicate gifts. Downloads
use the bot’s existing Telegram credential; bot/file URLs and tokens are never
published. JPEG copies are served from restricted API image storage.

Visitors can browse, follow shop links, reserve a gift, and cancel their own
reservation in the same browser. Reservation cookies are private/HttpOnly and
expire after30 days. No visitor email/name is collected. Browser administration
and owner-password setup have been removed, including their server authorization.

The API source and isolated tests live in `../wishlist-server/`. Its unprivileged
unit lives in `../ops/wishlist/`; runtime is `/opt/sabrina-wishlist`, private state
is `/var/lib/sabrina-wishlist` (0700). The authenticated ingest route
`/internal/telegram` is loopback-only and is **never proxied by nginx**. Its key is
kept in a private runtime file and an encrypted n8n header-auth credential, never
in source or public assets. See `../ops/wishlist-bot/README.md` for bot wiring.

Install `nginx-wishlist.conf` as the domain-specific wishlist snippet alongside
the unchanged performance snippet. Keep no-store/security headers and overwrite
forwarded client headers. No original portfolio rebuild/restart is needed.

Run maintenance, API, bot-routing/migration and original app tests. Exercise
synthetic gift ingestion and reservations against isolated databases only; never
seed production with test items. Deploy the reviewed versioned assets before HTML,
preserve old immutable releases and verify live routes/headers/mobile rendering.

## Restore the original portfolio

1. Inspect the active nginx config and backup for any intervening changes.
2. Restore `/etc/nginx/sites-available/sabrinababakulova.uz.before-wip-20261026`
   to `/etc/nginx/sites-available/sabrinababakulova.uz`.
3. Run `nginx -t` and, only if successful, `systemctl reload nginx`.
4. Verify HTTPS and a deep link return the original app.

Do not rerun `enable-gate.py` while the gate is already enabled: it deliberately
asserts the original proxy exists to prevent accidentally replacing the wrong block.
Existing cached copies on visitors' machines cannot be remotely erased, but the
server will not serve the original portfolio while the gate is active.
