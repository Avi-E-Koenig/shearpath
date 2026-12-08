# Staging cost report: DigitalOcean + domain

As of 2026-12-08. For the staging environment spec, [#262](https://github.com/Avi-E-Koenig/shearpath/issues/262). All prices are in USD, with no tax or VAT included.

## Bottom line

Recommended: a 2 GB droplet ($12/mo) plus shearpath.dev ($8.20 the first year, $12.20/yr after). That comes to about **$152 in year 1 and $156/yr after**.

Cloudflare DNS, Let's Encrypt TLS, the DigitalOcean bandwidth allowance and GitHub's container registry all cost $0 today. One cost needs checking before launch: GitHub Actions minutes on this private repo, which already run near or past the free tier (see [Hidden and conditional costs](#hidden-and-conditional-costs)).

## Sizing

The stack needs about 1 GB at rest and up to about 2 GB during a solve, so 2 GB is the smallest droplet that works. These figures were measured on the running demo stack (HOME-AEK, `docker stats`, 2026-12-08).

| Service | Memory at rest |
| --- | --- |
| api | 201 MiB |
| solver-worker | 168 MiB (a solve adds up to its 1,024 MB limit) |
| events | 162 MiB |
| postgres | 50 MiB |
| proxy (nginx) | 21 MiB |
| web (nginx) | 19 MiB |
| Caddy (TLS, new) | ~30 MiB (estimate) |
| OS + Docker | ~300 MiB (estimate) |
| **Total at rest** | **~950 MiB** |

- **1 GB ($6/mo):** too small. The stack fills it at rest, with no room for a solve.
- **2 GB ($12/mo), recommended:** fits at rest plus one solve. Needs a 2 GB swap file and the solver's container cap lowered from 2,560 MB to about 1,200 MB.
- **4 GB ($24/mo):** comfortable, with room for two solves or later growth. A resize from 2 GB to 4 GB takes a few minutes of downtime, so starting small costs nothing later.

Images after #258: api and events 497 MB, solver-worker 467 MB, web 240 MB. They fit the 50 GB disk of the 2 GB size easily.

## Line items

Only two items cost money in the recommended setup: the droplet and the domain.

| Item | Cost | Billing | Needed? | How checked |
| --- | --- | --- | --- | --- |
| Droplet, 2 GB / 1 vCPU / 50 GB (`s-1vcpu-2gb`) | $12.00/mo | hourly, capped monthly | yes | live, DigitalOcean API size list |
| Droplet, 4 GB / 2 vCPU / 80 GB (`s-2vcpu-4gb`) | $24.00/mo | hourly, capped monthly | alternative | live, DigitalOcean API size list |
| Weekly droplet backups | 20% of droplet: $2.40 (2 GB) or $4.80 (4 GB) /mo | monthly | optional | DigitalOcean backups pricing |
| Snapshot (manual, to pause or rebuild) | $0.06 per GB per month (~$0.30–0.60 for this stack) | monthly | optional | DigitalOcean snapshots pricing |
| Domain shearpath.dev | $8.20 year 1, then $12.20/yr | yearly | yes | live, Cloudflare Registrar availability check |
| DNS (Cloudflare, existing account) | $0 | none | yes | free plan |
| TLS certificate (Caddy + Let's Encrypt) | $0 | none | yes | free |
| Outbound bandwidth | $0 within 2 TB/mo included | monthly | yes | live, DigitalOcean API size list |
| GHCR image storage and pulls | $0 today | none | yes | GitHub Packages billing docs |
| GitHub Actions minutes | $0 within the plan's quota | monthly | yes | see Hidden and conditional costs |

## Options compared

Lean is the recommended option: it demos well and costs $12/mo. Pause-when-idle is cheapest if the demo is only needed around job applications.

| Option | Setup | Monthly | Year 1 | Year 2+ |
| --- | --- | --- | --- | --- |
| **Lean (recommended)** | 2 GB droplet, no backups, shearpath.dev | $12.00 | **$152.20** | **$156.20** |
| Comfortable | 4 GB droplet + weekly backups, shearpath.dev | $28.80 | $353.80 | $357.80 |
| Pause-when-idle | Lean, but snapshotted and destroyed between demos; assumes up 3 months a year | ~$12 while up, ~$0.50 while paused | ~$49 | ~$53 |

- Year 1 = 12 months of hosting + the first-year domain price ($8.20); Year 2+ uses the renewal price ($12.20).
- **Pause-when-idle trade-off:** bringing it back from a snapshot takes about 10 minutes, and the droplet gets a new IP, so the DNS record is updated each time. Both can be scripted. The nightly demo reset makes the data fresh anyway.
- **Commercial later:** none of these lock anything in. The same Compose stack moves to a bigger droplet or another host ([ADR 0008](https://github.com/Avi-E-Koenig/shearpath/blob/staging/docs/adr/0008-docker-everywhere-host-deferred.md)).

## Hidden and conditional costs

GitHub Actions minutes are the one real unknown. The other items below are $0 today, or only apply in edge cases.

- **GitHub Actions minutes (private repo):**
    - **Usage:** the last 30 days ran 218 workflow runs (197 CI, 18 release-please, 3 solver-image). They used about **2,650 job-minutes**, counted from the job durations, each job rounded up to a minute.
    - **Quotas:** GitHub Free includes 2,000 minutes a month for private repos, and Pro includes 3,000.
    - **Deploys add more:** each push to staging adds an image build and push plus the deploy, about 8–10 minutes, or roughly 300–400 minutes a month at the current pace.
    - **Unverified:** GitHub's timing API reports 0 billable minutes for these runs, so they're inside the plan's quota today. Which plan this account is on wasn't checked; the billing page shows it.
    - **If over quota:** Linux minutes cost about $0.008 each, so 1,000 extra minutes come to about $8.
- **GHCR (container registry):** container storage and pulls are free for now, and GitHub promises a month's notice before billing starts. If billing started, the listed rates are $0.25/GB-month storage and $0.50/GB transfer, beyond Pro's 2 GB and 10 GB. A deploy usually pulls only changed layers, tens to hundreds of MB. Keeping the last 3–5 image tags caps storage at a few GB.
- **Backups:** off in the lean option. Staging data is fictional and re-seedable, and the Compose files live in git, so a lost droplet means a rebuild, not data loss.
- **Region:** the DigitalOcean size list for the new team doesn't offer these sizes in `fra1`; `ams3` (Amsterdam) and `lon1` (London) are offered at the same price. Latency is about the same for Europe and the Middle East.
- **Domain renewal:** the .dev price goes from $8.20 to $12.20 after year 1. .dev is HTTPS-only (HSTS preloaded), which Caddy handles.

## Ways to cut cost

The biggest lever is making the repo public: public repos get unlimited free Actions minutes and free public packages, and a public repo is also what a portfolio link usually points at.

- **Make the repo public:** removes the Actions-minutes risk entirely. The solver image (`shearpath-solver`) can stay a private package. Check first that nothing secret is in the git history; GitGuardian already scans every PR.
- **Pause between demos:** snapshot and destroy the droplet when no one is looking, about $0.50/mo while paused (see [Options compared](#options-compared)).
- **Run CI's slow jobs only when they matter:** skip the stack and live-solve jobs on docs-only PRs. That saves roughly half the minutes on those runs.
- **Skip backups:** already the case in the lean option.
- **Already free:** Cloudflare DNS, Let's Encrypt certificates, 2 TB/mo of droplet bandwidth, and GHCR for now.

## Sources

Live checks, 2026-12-08:

- DigitalOcean API, droplet size list (the new Shearpath team): droplet prices, disk and bandwidth
- Cloudflare Registrar API, domain availability check: shearpath.dev and other extensions' prices
- GitHub API, workflow runs and job timings for this repo over the last 30 days: Actions usage
- `docker stats` on the HOME-AEK demo stack: memory per service

Pages:

- [DigitalOcean backups pricing](https://docs.digitalocean.com/products/backups/details/pricing/)
- [DigitalOcean snapshots pricing](https://docs.digitalocean.com/products/snapshots/details/pricing/)
- [GitHub Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)
- [GitHub Actions billing](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions)

The Actions per-minute overage price is approximate and wasn't checked on GitHub's page.
