# Telegram-only wishlist bot

**Bot:** @material_gowrl_bot (existing Browka workflow; no second webhook/poller).

Only Sabrina's numeric Telegram sender and private-chat ID141023937 can publish.
Send a JPEG photo with gift name/details and an HTTPS product link in its caption,
or send the photo first, wait for its confirmation, then the text/link within24
hours. If the link arrives before the download completes, resend it after the
confirmation; unresolved links stay retryable across restarts. Text replying to a photo
also works. Only one photo is used per wish; albums with a caption only on the first
photo publish that first wish and later photos become a new pending photo. Other
conversations continue through the existing bot unchanged.

The site is public browse/reserve/cancel only. There are no owner passwords or
browser gift-creation controls. Telegram retries are deduplicated by message ID.
Visitor cancellation requires that reservation's private browser cookie.

## Sources/tests

- `routing.cjs`: pure, allowlisted message classification.
- `payload-node.txt`: n8n Code-node body; reads actual downloaded binary via
  `this.helpers.getBinaryDataBuffer`. It is a function body, not a standalone script.
- `migrate.py`: offline, one-time, fail-closed graph/credential migration. It keeps
  original nodes and preserves separate unpublished draft changes. Never run it
  again against an already-migrated graph or against a running n8n container.

```sh
node --test ops/wishlist-bot/routing.test.cjs
python3 -m unittest discover -s ops/wishlist-bot -p 'test_*.py' -v
```

## Private runtime configuration

`/internal/telegram` is accessible only on the loopback API listener, never through
nginx. A dedicated random ingest key is kept in the service's restricted data
directory and in a new encrypted n8n `httpHeaderAuth` credential; header name is
`X-Wishlist-Ingest-Key`. The bot's existing Telegram credential is reused only for
file download/replies. Do not copy bot tokens, temporary Telegram file URLs, ingest
keys, private message fixtures, databases or backup receipts into this repository.

To update the workflow, test the actual node sources, check in-flight executions,
stop n8n, take a private SQLite backup, and migrate active/draft history graphs
separately. Read back the exact graphs, credential binding and version pointers;
verify foreign keys, restart and verify readiness/activation. Never replay fake
updates into production or post test messages to Sabrina/groups. Run synthetic
photo/link/reservation journeys against an isolated API/database and n8n runtime.
