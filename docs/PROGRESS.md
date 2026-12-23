# Progress log

Read this first when resuming. Plan: `docs/PLAN.md`.

## Checkpoints
- Code before the CRM work: commit `3049058` on `main` (tag push is refused by the git proxy, so the commit id is the checkpoint).
- Database before the CRM work: schema `backup_20261122` in the live project (full copy of every public table, row counts verified 2026-11-22).

## How to apply a migration live (no CLI in this environment)
1. Commit and push. 2. In SQL: `select net.http_get('https://raw.githubusercontent.com/PlayCryptoBall/cutcore-sales-portal/<sha>/supabase/migrations/<file>')`.
3. Run it in a DO block that checks `md5(content)` against local `md5sum`, `execute`s it and inserts into `supabase_migrations.schema_migrations`.
Edge function deploys import the file pinned to a commit sha (see the refresh function).

## Rules that later work must follow
- User-facing SQL reads and writes pursuit rows through `private.v_opportunities`, `private.v_activities`, `private.v_contacts`, `private.v_tasks`, `private.v_company_accounts` (and the views added later). Base tables are only for jobs and refresh functions.
- After adding a column to a table behind a view, `create or replace view` it (views freeze `select *` at creation) and re-set the `workspace_id` default on the view.
- New pursuit tables get `workspace_id ... default private.current_ws()`, a `private.v_*` view, RLS on, and no grants.
- Stage lists: use `private.active_stages()`; do not hardcode.
- Tests: `tests/run_all.sh` (resets t1–t3, loads the private legacy import, runs workflows, parsers and the browser suite). Fixtures use example names only.

## Done
| Date | Migration / change | Notes |
|---|---|---|
| 11-22 | Assessment, plan, checkpoint | |
| 11-22 | 029 workspaces | Shared "CutCore Supply" workspace (all 313 leads, both users); private workspace per person created at sign-in; 39 functions routed through views; branding per workspace; switcher in sidebar and phone title bar. Live. |
| 11-22 | 030 domain core | Services catalog (15, unit-typed estimate fields), units table, company_accounts (vendor status, relationship, DNC), contact provenance + buying role + DNC + guessed-email flag, project_participants (908 live rows from bidders, winners, owners, stakeholders; kept in step by trigger), tasks (next step mirrored, 9 AM ET due), stages Research → Awarded + Cancelled with relabels; ownership rule fixed for Research. Live. |

| 11-23 | 031 estimating + quotes | Live. Requests, integration keys, versioned quotes, pricing rules (none approved yet), Quote sent needs a version. |
| 11-23 | 032 awards/jobs/money | Live. Award needs a confirmation method, job handoff, dispatch-confirmed scheduling, invoices/payments, attribution, commission (scenario unless an approved agreement). |
| 11-23 | 033 documents + outreach | Live. Private bucket + storage rules, revisions; grounded outreach briefs, never sent. |
| 11-23 | 034 + estimate-intake function | Live. Endpoint deployed; no keys created, so nothing is connected. |
| 11-23 | 035 work views + UI | Lead Work tab, Tasks, Estimate requests, Money, Workspace settings, Today "Needs attention". |

## Next (not done)
- Saved views and a map view; offline handling beyond the existing stale indicator.
- Contact merge UI (company duplicate review exists for projects only); outreach follow-up from a sent-quote template.
- Export/restore of the new tables (existing exports cover leads); backup restore drill on a branch.
- Connect the estimate app (needs its code or a relay).

## Earlier plan notes
- 031 estimating and money: estimate requests (+ items, idempotency, missing-info), quotes/versions/lines, pricing rules (empty by default), change requests, stage requirements (Quote sent needs a sent version; Awarded needs an award record), awards, jobs + handoff, invoices, payments, attribution, commission agreements + traceable calculation.
- 032 documents: private storage bucket, revisions, signed downloads.
- 033 outreach briefs (grounded drafts, never sent).
- Estimate intake edge function (`estimate-intake`) with per-integration key + idempotency; fixtures only.
- UI: tasks on Today, lead page sections (participants, tasks, quotes, estimate requests, award/job/money), estimate request inbox, quote builder, commission view, workspace settings (branding, services, pricing rules).
- Final report.

## 2026-12-21 — Statewide Florida job-site coverage (migrations 036–038)
- One config-driven ArcGIS permit adapter (`supabase/functions/refresh/arcgis_permits.ts`); a new city or county is a `sources` row with a field map, no code.
- Building-permit feeds added: City of Miami, Cape Coral, Alachua County, Tallahassee (issued + pending applications), Lakeland, Weston (plus Orlando and Miami-Dade County already live).
- Site-permit (stormwater ERP) Early signals from four water management districts: St. Johns River, South Florida (county from the site outline via Census TIGERweb), Suwannee River, Northwest Florida.
- Benchmark: counties with a live job-site feed 2 → 57 of 67; permit/site feeds 2 → 13; about 400 new projects on the first runs.
- Outreach: contractor phone/email/license from permits, DBPR license link, record link per stakeholder, web-search link when no phone is listed.
- UI: Sources → Coverage shows a 67-county job-site coverage map.
- Gaps left: Southwest Florida WMD (Tampa Bay, Sarasota, Manatee, Pasco, Hernando, Citrus, Sumter, Hardee, DeSoto); its GIS servers were down on 12-20 and 12-21. Hillsborough, Tampa, Jacksonville, Broward, Palm Beach and Orange County building permits have no usable open feed (see the coverage registry).
- Tests: 63 workflow + 35 parser + 25 UI pass.

## 2026-12-21 (later) — Statewide permits, round 2 (migrations 039–046)
- Tyler EnerGov public-portal adapter (`energov.ts`): the portal's own anonymous search, newest first; value and contacts read only for commercial/structural permits. 34 portals live (Clay, St. Lucie, Okaloosa, Walton, Marion, DeSoto counties; Boca Raton, Hialeah, Miami Gardens, Delray Beach, Jupiter, Wellington, Palm Beach Gardens, Riviera Beach, Town of Palm Beach, Hallandale Beach, Oakland Park, Deltona, Ormond Beach, New Smyrna Beach, Winter Park, Maitland, Altamonte Springs, Winter Springs, Melbourne, Largo, Dunedin, South Pasadena, Zephyrhills, Bonita Springs, Sanibel, Marco Island, Fort Pierce, Surfside).
- Hillsborough County (Accela dashboard layer), Leon County (BLDS layer), Lee County development orders (site work).
- Southwest Florida WMD ERPs from the district's daily zipped shapefile (`zipdbf.ts`): range requests read only the .dbf (12 MB of 78 MB); the .shp is streamed for the recent records' outlines, state-plane West feet converted to lat/lon, county by TIGERweb outline. Fills Tampa Bay, Sarasota, Manatee, Pasco, Hernando, Citrus, Sumter, Polk.
- Portals behind a bot check ("challenge-required": Coral Gables, Doral, Pembroke Pines, Miramar, Sunrise, West Palm Beach, Pinellas Park, Hernando, Kissimmee) and JaxEPICS (bot token) are recorded in the coverage registry and not used. City of Tampa's GIS refuses the job (HTTP 403): switched off, not worked around.
- Benchmark: 51 live feeds (45 building-permit, 6 site-permit/early-signal); all 67 counties have at least one job-site feed; 21 counties have building-permit feeds.
- Tests: 63 workflow + 38 parser + 25 UI pass. Test DB now loads 04x migrations.

## Dec 21: CutCore Supply rebrand

- New name, logo, favicon and app icons (original CutCore Supply mark: segmented blade ring around a core).
- Every page title, sign-in screen, export, workbook, search vocabulary note and code identifier uses the new name; the scope column is now `scope_notes`, the scheduler secret `cutcore_cron_secret`, the scheduled jobs `cutcore-retry` and `cutcore-scheduler`.
- Live data kept (leads, history, notes); only the company name inside them was rewritten.
- Repository renamed to `cutcore-sales-portal` with a fresh history; the site moved to https://playcryptoball.github.io/cutcore-sales-portal/. Everyone signs in once more.

## Dec 22: refresh queue (every source refreshes, none cut off)

- Cause of the stale sources: the 4:15 AM collection started all 58 sources at once; the server ran them in one worker, which hit its 2-second CPU limit 11 seconds in and was shut down. 41 runs died mid-way and stayed "running", so neither the 5:15 check nor the hourly retry picked them up.
- A worker also stops 150 seconds after it starts, so a run sent to a busy worker inherits its clock and can be cut off (seen on the first queue test: Hialeah).
- Now: sources wait in a queue and go out in batches of three, each batch only after the previous one is done and its worker has shut down, so every batch gets a fresh worker; heavy sources (the SWFWMD file, FDOT PDFs) go alone. The dispatcher runs every 20 seconds. If a run still lands in a worker with under a minute left, it steps back into line without using a try, and every run's time budget is capped at what its worker has left. Runs that stop without reporting are closed after 4 minutes and retried (3 tries). The 5:15 check also retries stuck runs, the 5:30 snapshot waits for the queue (up to an hour), and late successes update the morning snapshot. The hourly retry also queues any source without a success in 26 hours.
- Managers are told about a failure only once its retries are used up. "Refresh all now" uses the queue; the Sources page shows what is waiting and running.
- Orange County development cases: the county server fails random fields; each field is now asked up to three times.
- "No new records" alarms set from each source's real history (SAM.gov 21 days, USAspending 45, Orlando 10, etc.).
