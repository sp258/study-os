# Study OS

Study OS is a Chinese-language study workspace for reviewing vocabulary and learning from mistakes. A student can test every new word added today, revisit older words, annotate a photographed problem, paste an AI-assisted explanation, and practice a related question. The dashboard brings the timetable, study timer, statistics and daily check-in together.

## Features and architecture

- Four mastery categories, manual corrections, spaced reviews, dated queues, timed retrieval practice and memory diagnostics.
- Private mistake photos, editable analysis, MathJax previews and linked variant exercises. AI analysis is a user-initiated copy/share and paste workflow.
- Weekly timetable, learning activity, timer and check-in calendar. Sign in on devices connected to the same project to load the same account.
- Static HTML, CSS and JavaScript, Supabase Auth, PostgreSQL and private Storage. The service worker caches the application shell. Cloud operations require connectivity.

## Fresh installation

1. Create a dedicated Supabase project using PostgreSQL 15 or later. Enable email/password authentication. Set the Auth Site URL and allowed redirect URLs to the exact address of this installation.
2. In its SQL editor run each entire file, in order, stopping on any error.
   1. `supabase_setup.sql`
   2. `supabase_migration_v1.7.sql`
   3. `supabase_migration_v1.9.sql`
   4. `supabase_migration_v1.9.1.sql`
   5. `supabase_migration_release.sql`
   6. `supabase_migration_table_privileges.sql`
3. Run `sh build.sh`, then `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist`. Open http://127.0.0.1:8000. For a phone use a separate HTTPS deployment.
4. Enter your hosted Supabase project URL and its publishable key on first launch. Register, confirm the email if enabled, then sign in. Each device needs the same URL and key. Legacy JWTs and server-side keys are rejected. The app checks format locally. Auth or database responses determine whether the project and key work together.
5. To preconfigure a deployment, copy `config.example.js` to `config.local.js`, replace both example values, and build with `STUDY_OS_CONFIG_FILE=config.local.js sh build.sh`. Keep that file outside version control. A valid deployment config takes precedence over browser settings. With device configuration, sign out and choose 更换项目 to enter a different project.

## Separate Netlify deployment

Create a **new site**. For manual deployment upload the contents of freshly built `dist/`. For Git deployment select the independent repository, set the build command to `sh build.sh` and publish directory to `dist`. The default build starts with a device setup screen. Configure Supabase Auth for the new HTTPS origin. Visit it online once, then use the browser install or Add to Home Screen action if offered. Increase the service worker cache version when releasing a new shell.

## Tests

Use a recent Node.js version (22 or later). Run `node --test tests/*.test.cjs`. For native migration tests set `PG_TEST_BIN_DIR` to a directory with initdb, pg_ctl, postgres and psql. Run as a non-root user. The suites create and remove temporary databases. In isolated environments that prohibit Unix sockets, `PG_TEST_LOOPBACK=1` selects loopback TCP. Run that option on a private test machine only.

Browser suites require Playwright, Chromium and local MathJax 3.2.2 assets. Install with `npm install --no-save playwright mathjax@3.2.2`, set `CHROMIUM_PATH` to a Chromium executable and `MATHJAX_ASSET_DIR` to the absolute node_modules/mathjax/es5 directory, then run each tests/*browser-regression.cjs script with Node. The suites use simulated accounts and API clients. See TEST-RESULTS.md for the acceptance scope.

## Privacy and status

Learning records and photos belong in the operator's Supabase project. Configure registration and email delivery for your users. The browser stores session information and optional public project settings. Runtime libraries load from jsDelivr. Sharing a photo with an external AI service discloses the selected material to that service. The app does not include an AI access key. A service worker installation alone does not verify that cloud operations work offline.

This is a private release candidate based on v3 Alpha 1.9.1. See AUDIT.md and RELEASE.md for licensing, remaining checks and the release decision.

For the full fresh-schema smoke test, put the same PostgreSQL binaries on PATH and run `sh tests/fresh-install.sh`. It creates disposable Auth and Storage SQL fixtures, applies all six files and checks two-owner access. Use a PostgreSQL build with pgcrypto.

## Project history

Study OS grew from a personal need to manage vocabulary and review photographed mistakes. The earliest surviving commit imported an existing v3 Alpha 1.8 on October 11, 2026. Four subsequently merged private pull requests document feature development, bug fixes and regression coverage through Alpha 1.9.1. The independent project will record its public release date after publication. See [the development history](docs/DEVELOPMENT_HISTORY.md) and [maintenance roadmap](ROADMAP.md).

## License

Study OS first-party code, SQL, tests and documentation are licensed under the [MIT License](LICENSE). Copyright (c) 2026 Aquarius. Third-party components retain their respective licenses and copyright notices. See [third-party notices](THIRD_PARTY_NOTICES.md).

Existing independent installations that already ran the first five SQL files can apply the sixth migration on its own. It removes default client table grants before granting the operations used by the app.
