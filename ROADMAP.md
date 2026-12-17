# Maintenance roadmap

| Stage | Work | Completion evidence |
|---|---|---|
| Before publication | Verify inclusion of the approved MIT license and third-party notices in the release archive. Obtain publication approval. | LICENSE and approved release checklist |
| Deployment acceptance | Use a new test Supabase project and separate HTTPS origin. Check email verification, signed photo access, two-account isolation, device sync and OS installation. | Redacted device and account test matrix |
| First independent release | Run CI on the independent repository, review the initial tree and publish release notes only after approval. | CI run and actual release date |
| Ongoing maintenance | Triage reproducible bugs, extend regression cases, review dependency updates, recheck migrations against supported PostgreSQL and browser versions. | Issue-linked fixes, test results and changelog entries |
| Localization | Extract labels incrementally as screens change and retain Chinese UI coverage. | Reviewed strings and regression checks |

These are planned activities without promised dates or adoption targets.
