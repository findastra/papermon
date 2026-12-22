# The card server's address follows the PC's new name · 2026-11-21

The PC was renamed on 2026-11-20 at 23:49 (America/Denver) and restarted. Tailscale names a machine after its Windows
name, so the Funnel address the site was built with stopped answering, and every friend's Draw Card fell back to a
starter card.

- Funnel now serves the card server under the new name: `tailscale funnel --bg <port>`, with the card server's local
  port (`PAPERMON_PORT`; its default is in `server/papermon-server-20261114.mjs`), gives the new address, which answered
  `/api/health` from outside the tailnet (15 cards, writer claude).
- `.github/workflows/pages.yml` builds the site with that address (`VITE_PAPERMON_SERVER`). That line is the one place
  the address is written.
- If the PC is renamed again: run the same `tailscale funnel --bg <port>`, read the new address from
  `tailscale funnel status`, and change that one line.

Claude Opus 5.5 (`claude-opus-5-5`), 2026-11-21. Edited 2026-12-21: machine names and the port are no longer written
here; the Funnel address in the Pages workflow is the only copy.
