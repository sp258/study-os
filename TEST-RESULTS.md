# Acceptance results · 2026-12-17

| Test | Environment | Observed result |
|---|---|---|
| Node regression suites | Node 24.24.0, including the two native migration suites on disposable PostgreSQL | 328 passed, 0 failed, 0 skipped |
| Fresh install | Blank PostgreSQL 19, synthetic auth/storage schemas, all five scripts | Completed; two-owner SQL assertions passed and rolled back |
| Baseline browser regression | Headless Chromium, synthetic Supabase, real local MathJax | 21 checkpoints passed |
| Math input | Same | 13 checkpoints passed |
| Check-in/UI regression | Same | 19 checkpoints passed |
| Word management regression | Same | 19 checkpoints passed |
| Alpha 1.9.1 browser acceptance | Same | 17 groups passed, no reported page errors or missing math assets |
| First-run browser test | Requests intercepted, mock Auth, browser storage | First setup, rejecting a secret key, config persistence, signup dispatch, failed login feedback and project change passed |
| Static build | sh build.sh | Built dedicated deployable site; configuration has no default project |
| Cloud privacy | Exact original endpoint identifier and client key checked against release files | No matches |
| GitHub Actions | Workflow included for Node, native database tests and build | Remote run pending |

The browser scenarios exercised responsive viewports including 320px mobile, 768px tablet, landscape, 1024px desktop and enlarged text, account transitions, draft protection, math rendering, check-ins, school schedule edits, service-worker update protection and offline shell caching. Some older UI tests required selecting the current mastery filters or expanding the review panel. A real partial-sync rendering fault was fixed before the passing runs.

Hosted email delivery, real Supabase token refresh, Storage HTTP signing, physical two-device synchronization, independent Netlify hosting and OS-level PWA installation remain unverified. The SQL tests exercise genuine PostgreSQL policies with simulated Auth identities. Production services were never contacted. See README.md for ways to rerun each group.

## License and icon revision

The targeted service-worker suite passed 8/8, including removal of the previous icon cache. Both manifest PNGs decoded at the declared sizes, differed from the previous candidate, and matched their static build outputs. The Apple touch icon resolves to the new 192px export. Both third-party license files were compared to the versioned upstream package and to the deployment output. The original application acceptance counts above belong to the preceding release-candidate run.

## Base-table privilege hardening

Local PostgreSQL 19 passed the fresh installation with excessive default table grants, repeat application of the sixth migration, the effective permission matrix and the existing two-account SQL checks. Omitting the new migration caused the matrix to fail as expected. The Node suite passed 328/328 including native database tests, and the static build succeeded. Hosted CI for this revision awaits execution. Hosted Auth email, Storage HTTP signing, two physical devices, Netlify HTTPS and OS-level PWA installation remain pending.
