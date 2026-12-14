# Critical dependency patches — 2026-12-14

Updated Next.js and its paired ESLint configuration from 16.3.8 to 16.4.6. Pinned the transitive `cross-spawn` package to 7.1.2 with an npm override and regenerated the lockfile. Product source and behavior are unchanged.

Next 16.4.1 fixes the critical advisories [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) and [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw); 16.4.6 also includes later fixes on that minor line. `cross-spawn` 7.1.0 fixes [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), while [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) requires at least 7.1.1. The override prevents a compatible transitive dependency from resolving to the old 7.0.6 version again. No major-version upgrades were introduced.

Validation on Windows:

- Clean locked install with dev and optional dependencies, lifecycle scripts disabled.
- `npm run build:static` and `npm run build` passed using Node 26.13.1. Static build retains the existing large-chunk warning; the full build retains Vinext's route-classification notice.
- All 21 tests in `tests/publisher.test.mjs`, `tests/browser-library-test-20261019.mjs`, and `tests/article-summary-test-20261019.mjs` passed using Node 24.24.0 with `--experimental-transform-types`. Node 26 no longer accepts that flag, and plain strip-only mode cannot transform this project's TypeScript parameter property. This existing test-runtime compatibility issue was not changed here.
- `npm ls next eslint-config-next cross-spawn sharp --all` confirms Next/config 16.4.6, cross-spawn 7.1.2, and sharp 0.35.5 with no dependency errors.
- `npm audit --package-lock-only --json` reported **0 critical**, 5 high, and 12 moderate package findings. The remaining advisories require separate work; this change does not claim a clean security audit.
- Lint still reports 6 errors and 13 warnings. Repeating lint with the original 16.3.8 Next config/plugin produced the exact same 19 diagnostics by file, rule, severity, line, column, and message. This change adds no lint failures.

No site was deployed, server started, database migrated, or provider credentials used during validation. Publishing/merging and deployment are separate steps.
