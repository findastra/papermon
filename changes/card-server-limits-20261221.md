# The card server's limits and checks (2026-12-21)

Astra, 2026-12-21: fix the card server now, in one pull request, with both outside reviewers. A read-only check by two
outside reviewers that day asked for these limits and checks; all of them are in `server/`:

- Requests a minute per address and per reader, before any other work; daily caps on stored thumbs and messages, and
  a message keeps at most 4,000 characters; friends' writes pause while the data folder's drive is nearly full.
- A card that is being made holds its estimated cost until it is done, so cards started together can't overspend the
  day's budget; one daily total covers friends' and the mint pass's spending.
- Astra's page moved to its own loopback port, which the tunnel never carries. It can't be framed by another page, and
  its key travels in a header, never in an address. The server no longer prints the key.
- POSTs must be JSON, and a browser may send them only from Papermon's own pages. Friends see a few fixed words when
  something fails; the full reason stays in the server's log on Astra's PC.

`npm test` in `server/`: 32 tests, offline, no AI, no money (16 of them new). The settings are in
[docs/card-server-20261114.md](../docs/card-server-20261114.md). The change takes effect when the card server on
Astra's PC is restarted.

By Astra. Built with Claude Opus 5.5 (`claude-opus-5-5`).
