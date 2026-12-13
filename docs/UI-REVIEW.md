# Arrakis Command Nexus release review

12 December 2026 · Original baseline `01606ee` · Latest pass against `1e51786`

**Release recommendation — hold public rollout.** The most consequential defect is a successful-looking dashboard after a failed read. An operator deciding whether to restart, restore or moderate needs the source and freshness of the evidence. The first changes address that problem, mobile navigation, keyboard access and recovery. Staging verification is still required.

## Dashboard responsiveness and fidelity

- **Live data.** Maps and System consume validated snapshots from the existing server event stream. Recent snapshots move REST reconciliation to a 30-second interval. On a stream error, the client requests fresh readings and restores the shorter intervals. Changes in player counts refresh mounted rosters and positions. Regular polling still catches movements and account changes with unchanged counts.
- **Map interaction.** The tactical map and heatmap request a responsive terrain image and use the original 2048px WebP when zoomed. The 640px response measured 66,909 bytes locally. Pointer capture supports touch and mouse panning, and updates are limited to one per animation frame. Nearby bases and vehicles are grouped by screen distance. Clicking zoom controls no longer creates a teleport pin. Missing coordinates do not make an online player eligible for teleportation.
- **Large collections.** Item groups and inventories over 60 entries render only a scroll window with overscan. Use pages switches to 25-item keyboard-accessible sections. Audit keeps its 25-row table by default and offers larger batches of 250 with expandable virtual rows. These bounds reduce DOM work, not the amount of inventory JSON returned by the server.
- **Navigation.** Sidebar links prepare a route after 140 ms of hover or focus. The application skips this for offline, data-saving and reported 2G connections. Players, Maps and Characters have dedicated loading layouts.
- **Telemetry.** Open System → Monitoring → Browser performance for the current tab. The panel reports same-origin API resource duration, input event duration, contentful paint times and layout shifts. The two duration samples retain up to 200 numbers each. The input p95 includes qualifying events of at least 16 ms and is not an INP score. Browser support varies. This is local diagnostics for a production build, with no external collector, user identifiers, payloads or cross-session storage.

Local verification passed 175 Chrome regression cases, 15 screenshot comparisons, the production build, ESLint, TypeScript and the Impeccable scan. Tests include synthetic server events, an account missing coordinates, 100 overlapping bases, 500-item catalog and inventory fixtures, and a 1,000-entry audit history. A separate Chrome probe verified route prefetch on keyboard focus and no prefetch with Data Saver. Live cluster performance, physical touch devices and real player mutations were outside the read-only run.

## Player roster latency and data freshness

[Before · phone](screenshots/surfaces/players-latency-before.png) · [After · phone](screenshots/surfaces/players-latency-after.png)

The Players page starts its roster request alongside page scripts. The Map tab opens the interactive map and heatmap. History, Banned and Allowlist fetch when selected. The refresh control updates the active list. The drawer follows the selected Steam ID across roster refreshes and closes on disconnect. Coordinate lookups match both the account and map. The shared polling hook uses a shorter deduplication window for fast polls so the initial response does not routinely suppress the first scheduled update.

Characters no longer requests the same record again just because it arrived. The inventory panel distinguishes an empty save from an unavailable response and flags cached data after a refresh failure.

| Local cold visit to Players | Before | After |
|---|---:|---:|
| Desktop time until the fixture player was visible, median | 333 ms | 266 ms |
| Desktop samples | 333, 348, 330 ms | 266, 296, 242 ms |
| Phone time, single observation | 436 ms | 332 ms |
| Initial API requests including shell | 13 | 6 |
| Decoded JavaScript, desktop median | 1,465,763 bytes | 978,359 bytes |
| DOM elements, desktop median | 883 | 521 |
| Map images on the roster | 1 | 0 |

Run `node e2e/measure-roster.mjs` from `dashboard/frontend` with Chrome and the read-only populated production preview. Each run uses a fresh context, adds a 120 ms delay per API call and times navigation until Nara's button is visible. Request and size measurements include the next 1.5 seconds. These small samples are sensitive to machine load. They measure browser behavior under a simulated delay, not real server response times or production percentiles.

The preview regression suite checks a single roster read with no speculative map, character or other list requests, fewer than 700 elements and less than 1.25 MB of decoded scripts for Players. Local validation passed all 168 Chrome cases, 15 screenshot comparisons, the production build, TypeScript, ESLint and Impeccable checks. The workflow checks exercise delayed reads, independent list refresh, a location change, disconnect, inventory failure and recovery.

## Grant selection follow-up

[Before · selection above the catalog](screenshots/surfaces/selection-before.png) · [After moving review below the catalog](screenshots/surfaces/selection-after.png)

At 375px, adding the first item used to move its row down by 222px. The selection now stays at the bottom of the catalog, with the recipient and Review action together. Select the pencil to edit the list or save a preset. The checkmark removes an item. The catalog and editor use the same quantity, including the locked quantity of a pending retry. Batch review shows one line per item. An unconfirmed inventory response directs the operator to check inventory before granting again.

The regression case in `e2e/workflows.spec.ts` checks the row position with an existing preset, edit focus, quantities and removal. The narrow-screen case in `e2e/surfaces.spec.ts` simulates a failed write and an unconfirmed response. All writes in these cases are intercepted. The final local build passed 165 Chrome regression cases and 15 screenshot comparisons. ESLint, TypeScript and Impeccable checks passed.

## Operator workflows and engineering checks · 12 December 2026

| Priority | Operator problem | Changes under `dashboard/frontend/src` |
|---|---|---|
| P1 | A roster filter could move the current grant to a different recipient. | `app/(dashboard)/characters/page.tsx` owns the selection, keeps its recipient stable, asks before discarding and shows quantities in preview. `GrantSelection` saves reusable item lists without account or request IDs. |
| P1 | A matching display name can belong to another account. | `PlayerDetails` requests inventory only for a unique ID match. It offers location, session and character links, then hands moderation back to the existing confirmations. |
| P1 | An administrator could miss pending edits or restart a server while changing its identity. | `SettingsClient` tracks changes across sections, offers review and discard, and requires confirmation before submitting identity changes. `SettingsFinder` indexes field labels without reading saved values. |
| P1 | Nearby player targets overlapped in both themes. | `HaggaBasinMap` measures the map and groups player markers by screen distance. Offset badges retain a line to their anchor. Resize and zoom tests check all seven fixture players and detect intersections with landmarks. |
| P2 | Finding items and switching between the map and fleet took repeated navigation. | `GrantCatalog` provides wrapping categories, exact template favorites, recent items and selected feedback. Maps pairs the fleet with the map on wide screens and remembers the user's preferred order on smaller screens. |
| P2 | Operational exceptions and recent actions were hard to locate. | `OverviewPanels`, the Overview page and `Operations` surface affected services and stopped maps, with links and expandable activity. `PlayerTable` adapts its rows for phones. |
| P3 | Inconsistent spacing, icon sizing and keyboard behavior added friction. | `globals.css`, `Sidebar`, `DashboardShell` and `ActivityCenter` align panels, protect icons from shrinking, provide sticky table headers and add keyboard search and help. |

### Verification scope

**Previous local run** — 164 of 164 Chrome regression cases and 15 of 15 pixel comparisons passed on macOS. The production build, ESLint, TypeScript and diff checks passed. Impeccable reported no findings on the changed UI source. The highest observed CLS was 0.0464 on Characters. The largest decoded script total was 1,438,074 bytes, and the largest DOM contained 882 elements. These are fixture measurements. Live grant delivery, destructive operations, manual assistive technology testing and physical device coverage remain outside this run.

The Chrome suite exercises the production build with a read-only fixture. The route checks include axe rules tagged WCAG 2.0 and 2.1 A/AA and 2.2 AA, plus overflow and icon checks in both themes. Workflow tests cover empty and delayed responses, offline and recovery, permission checks, keyboard navigation and draft handling. The five render budgets enforce CLS at most 0.10, fewer than 3,000 DOM nodes and less than 2.5 MB of decoded JavaScript per initial load. Measurements cover an initial interaction-ready state plus 1.2 seconds. They cannot predict live performance with larger datasets.

The [visual reference set](../dashboard/frontend/visual/baselines) covers Overview, player details, quick grants, map controls and general settings. See [the design guide](DESIGN.md#11-dashboard-interaction-and-regression-checks) for comparison instructions. Earlier sections below retain their original test counts and screenshots for historical context.

## Populated preview · 12 December 2026

The read-only preview now uses one roster for the overview, players, character records and connection history. Seven sample players are distributed across four running maps. The fixture includes example inventories, snapshots and settings. The preview rejects writes and allows grant review without submission. Live servers still require editing permissions and enabled mutations.

[Phone grant review at 2×](screenshots/surfaces/grants-mobile-2x.png) · [Desktop grant review at 2×](screenshots/surfaces/grants-desktop-2x.png)

To reproduce the preview checks, run the fixture with `--mock-only --preview`, set `INTERNAL_API_URL=http://127.0.0.1:18099/api/v1` for server rendering and `DUNE_DASHBOARD_API_URL=http://127.0.0.1:18099` for browser requests. Set `DASHBOARD_PREVIEW=1` for Playwright only with this fixture. The CI workflow sets these values.

Local Chrome passed 146 tests. All 21 route entries were checked in both themes for failed API reads. The fixture recorded no unmatched requests. Phone and desktop tests select a recipient, browse templates and close a grant preview while checking for write requests. These samples do not verify live data, in-game delivery or visual equivalence to an external design.

## Dashboard follow-up · 12 December 2026

The follow-up used the Impeccable polish workflow against `e73f0eb`. The local Chrome preview used read-only fixtures and simulated failures. The visual sweep covered all 21 route entries at 375, 820 and 1366 CSS pixels, including the Incidents redirect. The regression suite adds 320px coverage and both themes at 1280px.

| Priority | Finding | Change and verification |
| --- | --- | --- |
| P1 | System showed zero availability and no incidents before the server responded. | `UptimeChart` separates pending, empty and failed requests from measured availability. A simulated 503 verifies that the chart makes neither claim. |
| P1 | The active navigation item and selected Settings tab measured 4.32 and 4.01 against their light backgrounds. | `globals.css` and `Sidebar` increase contrast. Route tests now run axe rules tagged WCAG 2.0 and 2.1 A and AA in both themes. |
| P2 | Four sets of time buttons controlled one history query and one download. | `system/page.tsx` owns the shared selector. A regression test checks the request and download URL while the availability window stays independent. |
| P2 | Saved accent changes had no effect. Small zoom buttons, log rows, filters and disclosure controls were hard to tap. | `DashboardShell` applies the preference. `LogStream` and shared controls use 44px targets. Tests exercise saving, reloading and changing viewport width. |
| P2 | Characters gave account-restricted viewers server instructions. | The page distinguishes role restrictions, failed schema checks and disabled editing. [Before](screenshots/surfaces/characters-before.png) · [After](screenshots/surfaces/characters-after.png) |
| P3 | Redundant labels competed with headings across pages. | Removed repeated labels and aligned panel headings. [Announcements before](screenshots/surfaces/announcements-before.png) · [After](screenshots/surfaces/announcements-after.png) |

The automated checks cover the rendered states they encounter. They cannot establish full accessibility conformance, actual game delivery or production availability. Verify those separately on staging.

## Repository UI coverage · earlier pass

I inventoried the repository for user-facing code and traced the custom browser UI to `dashboard/frontend`. The App Router contains 21 page files, four layouts, five loading files, one dashboard error route and one not-found page. There are 30 files in `src/components`. The Incidents path redirects to Watchdog. Outside that app, the repo includes command-line help and setup prompts, deployment output, generated API documentation and Discord notification payloads. This was a UI and interaction review. It does not certify the backend, database, host scripts or infrastructure.

| Priority | Finding and change | Evidence |
|---|---|---|
| P1 | SessionMenu previously redirected on logout failure. A failed request now leaves a retryable sign-out control and warns that the session may remain active. Login retries the status request in place and restricts the post-login destination to local paths. MfaPanel allows cancelling setup and confirms disablement. | [Account setup](screenshots/surfaces/setupRequired.png) · [Sign-in with MFA](screenshots/surfaces/mfaRequired.png) |
| P1 | The map container suppressed focus on marker clicks, and its anchored teleport panel could be clipped. The pan handler now leaves interactive controls alone. HaggaBasinMap uses the shared modal, including result feedback. BackupList names the selected snapshot. | [Map dialog](screenshots/surfaces/imperial-testing-station.png) · [Shutdown](screenshots/surfaces/begin-shutdown-sequence.png) |
| P1 | A populated administrator row and Add button could be clipped by the shell. The controls now wrap. Removal confirms the username. LogStream used all available phone width for metadata. Narrow rows now have two lines and a keyboard-accessible full message. | [Administrator](screenshots/surfaces/reset-password.png) · [Logs](screenshots/surfaces/logs.png) · [Entry](screenshots/surfaces/log-entry.png) |
| P2 | Warnings, uptime legend, update and announcement actions now wrap at narrow widths. Shared recovery panels avoid displaying raw exception messages. Loading has a status announcement. Notifications fit the viewport. | [Missing page](screenshots/surfaces/404.png) |
| P2 | The deployment wizard reported eight steps for nine stages. Updated the count, added reduced motion and color preferences, grouped CLI help and removed forced escape sequences from Make help. Discord notifications use readable event names and identify the application. | `dune`, `Makefile`, `scripts/deploy.sh`, `scripts/lib/common.sh`, `dashboard/backend/services/discord_embed.py` |

### Verification and remaining scope

- `dashboard/frontend/e2e/surfaces.spec.ts` discovers page files and runs a 320px smoke test per route. It checks actual element boundaries in addition to document width. The new tests also cover setup validation, sign-out failure, MFA cancellation, backup and service cancellation, the two previously flagged map landmarks, administrator controls and log details.
- Chrome inspection included 21 routes plus five secondary views at 320, 390, 768 and 1440 CSS pixels. For the 104 samples, axe reported no outstanding violations under the selected WCAG 2 A/AA, 2.1 AA and 2.2 AA tags after rerunning changed views. Additional 320px checks covered account and error states and 11 dialogs. The former map finding is resolved for the sampled landmarks. Sampled checks do not cover every live data permutation or establish full conformance.
- Final Chrome suite ran 94 tests. 93 passed and the existing administrator creation and removal test remained skipped. The frontend production build, TypeScript, ESLint, Git whitespace check and Impeccable detector passed. Two isolated Python tests check Discord payload presentation. Shell syntax, CLI and deployment help, and Make help were checked without deploying or sending messages.
- Still outstanding for release are real account and role changes, session expiry, assistive technology and physical touch testing, concurrent changes, populated character grants and live recovery, rollback and restart operations. The fixture rejects writes and does not simulate every integration or live log stream. Generated API docs and the full terminal deployment sequence were not exercised against a deployed host. The recommendations below remain relevant where they do not conflict with this update.

## Earlier blade redesign and validation

This pass extends the Overview design to every remaining destination. It supersedes the earlier route notes where they differ. The engineering priorities and release gates below still apply. Paths in this section are relative to `dashboard/frontend/src/app/(dashboard)` unless stated otherwise.

| Task | Changes and evidence |
|---|---|
| Monitor or operate the server | `system/page.tsx` separates Monitoring, Power & maintenance, and Restart schedule. Compact readings put utilization and available capacity together. History charts remain available. Schedule polling preserves an in-progress edit. [Before](screenshots/blades/before-system.png) · [After](screenshots/blades/1440-system.png) · [Tablet controls](screenshots/blades/768-Power.png) |
| Investigate service issues | `logs/page.tsx` places service selection first and groups export options. `watchdog/WatchdogClient.tsx` brings 24-hour counts into the summary. Restart actions identify the target in a confirmation, prevent overlapping requests and report the outcome. [Watchdog](screenshots/blades/1440-watchdog.png) |
| Administer access | `settings/SettingsClient.tsx` groups preferences, server access, security and integrations. Import and export remain available across sections. Switching sections preserves mounted form inputs. [Before](screenshots/blades/before-settings.png) · [After](screenshots/blades/1440-settings.png) · [Phone](screenshots/blades/390-settings.png) · [Security](screenshots/blades/768-Security.png) |
| Manage characters | `characters/page.tsx` keeps the roster and edit permissions visible, limits roster height on phones, hides the unused editor when the roster is empty and folds the schema reference. [Before](screenshots/blades/before-characters.png) · [After](screenshots/blades/1440-characters.png) |
| Prepare maintenance | `backups/page.tsx` puts inventory before scheduling and distinguishes the saved schedule from its draft. The empty message fits small screens. `updates/UpdatesClient.tsx` folds manual instructions and avoids an up-to-date claim when build identifiers are missing. [Backups](screenshots/blades/1440-backups.png) · [Updates](screenshots/blades/1440-updates.png) |
| Tune the server | `resources/page.tsx` filters by label, key and description. `game-settings/page.tsx` provides retry, section navigation and a direct path to the full editor. `src/components/ConfigEditor.tsx` searches within a file and counts edits per file. Refreshes retain drafts for keys whose source values are unchanged. [Game settings](screenshots/blades/1440-game-settings.png) · [Config files](screenshots/blades/1440-config.png) |
| Communicate | `announcements/page.tsx` puts scheduled messages and history ahead of optional automated broadcasts. `src/components/DiscordSettings.tsx` explains first-time setup and retains webhook and announcement drafts on failed submissions. [Discord](screenshots/blades/1440-discord.png) |
| Review activity | `economy/page.tsx` puts the review queue before manual reports. `moderation/page.tsx` groups enforcement limits above violations. `audit/AuditClient.tsx` adds a clear-filter action beside the active filter. |
| Sign in and check status | `src/app/login/page.tsx` uses the illustrated horizon and removes destructive account recovery advice. `src/app/public/page.tsx` gives status, capacity, uptime, region and refresh timing a single home. [Before](screenshots/blades/before-login.png) · [After](screenshots/blades/1440-login.png) · [Phone](screenshots/blades/390-login.png) · [Public](screenshots/blades/390-public.png) |

### Design and engineering decisions

`src/components/Workspace.tsx` provides PageTitle, Readings and ViewPicker. These use the existing theme tokens, semantic description lists and native buttons with a pressed state. Page components own their data, permissions and actions. The illustrated horizon appears on entry points. Operational screens reserve space for the task. The monitoring summary removes two dynamic visualization imports while retaining time-series charts. No production performance gain has been measured.

### Validation for this pass

- The production build, type check, ESLint and whitespace checks passed. Impeccable returned no findings in the scanned source diff and shared workspace component.
- Chrome rendered 21 routes, including the Incidents redirect, plus five secondary settings and system views at 390, 768 and 1440 CSS pixels. Tablet used the light preference and desktop and phone used dark. All 78 samples fit the document width and returned no axe violations for the tested WCAG tags after fixes. The populated update fixture exposed an additional light-theme contrast problem. That state passed at all three widths after correction.
- The fixture regression suite passed 64 tests with one existing skipped administrator creation/removal test. Added coverage includes changing settings sections on mobile, searching and saving across config files, cancelling and confirming service restarts, and retaining a failed webhook draft.
- For read-only exploration, start the fixture with `node e2e/capture-docs-screenshots.mjs --mock-only --preview` in `dashboard/frontend` in place of the ordinary fixture in the reproduction steps below. The preview rejects write requests. Some endpoints still exercise unavailable and empty states. The screenshots use synthetic data, including browser-supplied fixtures.
- **P1 before release** — verify permissions, live authentication and MFA, restoration, update and restart recovery on staging. Concurrent edits to the same config key still need a conflict policy. The editor accepts new remote values for changed keys. The screenshots and automated checks cannot establish full WCAG conformance or cover every populated dialog.
- **P2 follow-up** — profile long rosters and histories, check real-device keyboard and screen-reader navigation, and verify the previous 320px map findings. Mounted inactive views trade some background work for draft retention. Measure before changing that behavior.

## Earlier Overview redesign

The following results supersede the earlier overview, navigation and map findings. The release gate for live operations remains open.

| View | Evidence |
|---|---|
| Overview | [Previous desktop](screenshots/refresh/old1440.png) · [New desktop](screenshots/refresh/home1440.png) · [Tablet](screenshots/refresh/home768.png) · [Phone](screenshots/refresh/home390.png) |
| Daily operations | [Map fleet](screenshots/refresh/maps1440.png) · [Players](screenshots/refresh/players390.png) |

- `components/Sidebar.tsx` groups all 19 destinations into four task areas. Find a page accepts task terms such as “restore”, “ban” and “memory”. Enter opens the first match. Escape clears the query.
- `app/(dashboard)/page.tsx` and `OverviewPanels.tsx` replace the duplicated map summaries and nested status cards with linked readings, prioritized service rows, host meters and recovery actions. Failing checks open automatically. Service details provide controls. `components/NetworkSparkline.tsx` uses a small inline SVG with distinct line patterns.
- `maps/page.tsx` confirms individual interruptions, reports partial bulk failures and shows a single fleet base count. The API provides partition IDs but no mapping in MapStatus. `players/page.tsx` removes a duplicate location panel. `PlayerTable.tsx` differentiates empty and filtered rosters. `HaggaBasinMap.tsx` keeps explanatory text off the plot and gives markers more space.
- The refreshed build passed TypeScript, production compilation, lint and Git whitespace checks. Chrome ran 60 passing tests with one existing admin skip. After the final map contrast and motion changes, the release suite passed all 10 cases on the standalone build. The other 51 were not repeated after that last adjustment.
- Overview, Maps and Players passed the selected axe rules at 320, 390, 768 and 1440px, including the formerly overlapping phone points. Tablet used light mode. Other widths used dark mode. This covers the fixture geometry only. Check densely populated maps on physical devices.
- The results below record the initial audit for comparison. The fixture is suitable for navigation and simulated data. Real sign-in, role-specific workflows, persistence and cluster operations still require staging.

## Evidence and bounds

The repository packages a self-hosted Docker game cluster, CLI, deployment profiles, FastAPI services and a Next.js operator console. This review follows the UI from route to component to request boundary. Infrastructure and backend internals were outside the line-by-line review. Paths below are relative to `dashboard/frontend/src`. Dashboard route names map to `app/(dashboard)/<name>/page.tsx` unless specified.

- 21 page entries including the incidents redirect. Local production Next builds, Chrome via Playwright, 390, 768 and 1440 CSS pixels by 900. Baseline and implementation screenshots across all entries. The default persisted dark theme won over the tablet system preference in the baseline. Later tablet checks explicitly selected light mode. A separate keyboard test used 320px and player dialogs ran at 390 × 360.
- The repository’s `e2e/capture-docs-screenshots.mjs` mock supplies a token-only cluster with four maps. Missing endpoints return 404. This made it possible to check failed reads. The message “not mocked” is fixture content. The original character schema and backup schedule fixtures returned arrays for object endpoints. These are harness defects, not evidence that a live server returns those shapes.
- Additional browser response fixtures exercised populated or successful reads on Audit, Config, Game settings, Discord, Economy, Moderation, Players, Public, Resources and Watchdog. Synthetic account and server data were used throughout. No real backup, shutdown, ban, teleport, grant, credential change, Discord delivery or software update was performed.
- Hallmark’s hierarchy, surface, focus and motion criteria were applied against [the project design system](DESIGN.md). Impeccable’s technical audit and craft checks informed the engineering pass. The detector flagged the unused spring token in `app/globals.css`. Removed after checking references. Automated inspection cannot establish full WCAG conformance.

## Priorities and decisions

P0 means stop use immediately. P1 means resolve before release. P2 means schedule in the next iteration. P3 is lower-impact polish. S is a localized change, M spans a workflow or shared primitive, L needs multiple systems or environments.

| Priority | Impact and evidence | Implementation or acceptance test | Effort and dependency |
|---|---|---|---|
| P0 | No confirmed P0 in the exercised paths | No assessment of production data integrity or authorization follows from this result | Staging required |
| P1 | Config displayed “All baselines current” after a failed request. Economy and Moderation asserted monitoring with no response. Audit showed zero after failed reads. | Changed Config, Economy, Moderation, AuditClient and Announcements to distinguish failures from empty results. Resources now offers Retry instead of permanent skeletons. Public uses unknown counts and flags cached readings. LogStream distinguishes failed history from an idle stream. | M, shared ApiError and SWR state |
| P1 | The same fallback risk affected Backups and Players. An unavailable restore list can look empty. A failed restrictions list can look like nobody is banned. | Fixed list error handling in `backups/page.tsx` and `players/page.tsx`. Failed schedule reads hide the editor. Backup creation stays available independently. Test background refresh during edits and review `hooks/usePropState.ts` for resets on remote changes. | M, fixture support and draft conflict policy |
| P1 | An open phone drawer could leave the desktop main area inert. Hidden desktop controls broke wraparound. Ban lacked the keyboard behavior of Kick. | Changed DashboardShell and Sidebar to release inertness and body locking on resize, and skip hidden controls. Shared native Modal makes the background inert, restores the opener and supports vertical scroll. Tested Escape and Cancel without executing mutations. | M, shared shell and 20 ConfirmDialog call sites |
| P1 | Four System chart containers exposed interactive descendants as one image. Populated Config fields had detached labels. Audit details required clicking a row. | MetricsChart now uses a named group. Chart range buttons expose selection. ConfigEditor binds visible labels and provides switch focus. Audit action buttons expose expansion and export rejects HTTP failures. | S, components and browser checks |
| P1 | Live role boundaries, expiry mid-edit, MFA recovery, rollback and destructive feedback remain unverified. | Open release gate. Run isolated staging with viewer, editor and operator accounts. Revoke a session mid-form, simulate interrupted updates and failed restore, then verify recovery, audit records and permission-sensitive controls. | L, disposable cluster and accounts |
| P2 | Overview polling used an interval of zero while connected. Updating a ref alone does not restart a stopped timer. | DashboardShell keeps a 60s reconciliation interval with SSE, 30s otherwise. Verify stream loss and reconnect under load. The additional request per active minute trades traffic for freshness. | M, event stream and SWR |
| P2 | Mobile Audit actions clipped. Several horizontal regions lacked keyboard access. Some map points overlap on phones. | Header actions wrap. Status, backup, watchdog and announcement regions can receive keyboard focus. Map presets remain available. Cluster nearby points or present an accessible disambiguation list before pin selection in HaggaBasinMap. | M, map geometry |
| P2 | Status card decoration competed with gauges. Amber map code measured 3.15:1 on parchment. | Removed a decorative rule and icon housing, reduced heading scale, kept tabular values, made section labels sentence case. Use semantic accent for code and focus rings. | S, global CSS and StatusCard |
| P2 | Important workflows are difficult to isolate. Characters spans 1,151 lines at baseline, System 853, SettingsClient 812 and UpdatesClient 752. | Extract one tested mutation at a time, starting with character selection and draft ownership, then update polling and cancellation. Keep server policy in the API. | L, contract fixtures first |
| P3 | Repeated labels, abbreviations and overlapping terminology increase scanning effort. | Fixed singular player counts and clarified network direction. Next align “Configuration”, “Game settings” and “Settings” with file editing, gameplay and account administration respectively. Keep route URLs stable. | S, navigation and copy review |

## Route and workflow inventory

| Entry | Observed experience and next check |
|---|---|
| `/` | Health, population, host load, uptime, service and map actions. The old resource title wrapped inside a warning-colored panel even on a healthy fixture. Keep warnings conditional on a threshold. Verify stale metrics during disconnect. |
| `/maps` | Map fleet, service actions and map instructions. Stop all opens a named confirmation that can be cancelled. Exercise per-map failures, long service names and concurrent restarts in staging. |
| `/players` | Online table, bans, history, allowlist, heatmap, pins. Kick and Ban tested with a populated row. Verify partial bulk failures, selection across refresh, and keyboard alternatives to pointer pin placement. |
| `/characters` | Empty roster, stats and category panels. Guarded missing schema summary fields. Require an explicit schema-unavailable message and verify populated grant, teleport, reset and save conflicts. |
| `/economy` | Summary, alert creation and feed. Separate summary and feed errors. Test malformed details and acknowledgement with retained server data. |
| `/moderation` | Chat Guard settings and violations. Clear is unavailable without usable entries. Test confirmation against a populated list and failed clear. |
| `/backups` | Scope, scheduled snapshots, retention, restore and delete. Corrected the screenshot fixture’s schedule shape. Prove restore and rollback in an isolated volume. |
| `/announcements` | Send, recurring schedules, automated quotes and history. Failed lists now report the affected section. Verify timezone and recurring edits across daylight saving boundaries. |
| `/watchdog`, `/incidents` | Redirect preserves one destination. Tested the error panel and successful status with empty crash history. Verify restart feedback against one failed service. |
| `/updates` | UpdatesClient combines version, automatic checks, Steam setup and manual actions. Retain last-known timestamps when checks fail. Verify pending update, rollback and automatic update confirmations. |
| `/config` | Four file selectors, draft fields, drift and restart notice. Tested failed drift, empty fields and numeric input. Review multi-file draft retention and validation for blank numbers. |
| `/game-settings` | Same UserGame.ini source with a different task model. Checked failed and synthetic reads. Reconcile invalidation after either editor saves. |
| `/resources` | Memory and CPU caps. Kept edits across revalidation and added retry. A stale draft still needs conflict detection before concurrent saves. |
| `/system` | Ranges, gauges, uptime, restart scheduling and shutdown. Add textual chart summaries. Check warning countdown, cancellation and emergency failure states. |
| `/logs` | Service, range, query, export, auto-scroll and virtual rows. Stream and history can fail independently. Verify sustained traffic, long lines and an operator reading older entries with auto-scroll off. |
| `/settings` | SettingsClient covers export, administration, passwords and MFA. Exercised visible general controls with mocks. Confirm persistence by rereading saved values. The existing test only checks the button resets. |
| `/discord` | DiscordSettings and recent events. Tested retry and a successful empty webhook response. Check secret masking, invalid URLs and test-delivery failure in staging. |
| `/audit` | AuditClient filters, CSV/JSON, row details and pagination. Narrow keyboard expansion tested. Verify multiple pages and failed downloads with real records. |
| `/login` | Standalone entry and error feedback. Check password manager, MFA challenge, invalid code, safe return URL and lockout using real accounts. |
| `/public` | Separate status view. Failed reads formerly displayed zero players and maps. Verified unknown and synthetic online states. Test real public reachability independent of an admin session. |

## System and engineering review

**Identity and hierarchy.** Keep Inter, dark slate and parchment surfaces, amber accents, Lucide icons and the worm mark. Cluster health and data freshness are separate signals. Keep those visible before the longer region name on phones. The server name occupies the shell heading. Route headings should use a predictable second level so the destination is easy to find without the rail. Economy still opens on counts and Audit lives among footer links. Add a route title for Economy and a labelled administration group if operators struggle to find audit history. Preserve the current grouping until that is tested.

**Components.** Use `globals.css` and `tailwind.config.js` as the theme boundary. The implementation retains glass surfaces and separates labels, values and explanatory text. Next consolidate repeating semantic tone classes from `lib/health.ts`, `StatusCard` and local severity dictionaries. Use 16px between related controls, 24px between sections and 20px standard panel padding with a narrower phone option. Avoid stacking shadows on nested groups. Introduce a shared page heading only after resolving the mobile action slot. Do not force charts, settings forms and dense logs into one card API.

**Accessibility.** WCAG review priorities include 1.3.1 relationships, 1.4.3 contrast, 1.4.10 reflow, 2.1.1 keyboard, 2.4.3 focus order, 2.4.7 visible focus, 2.5.8 target spacing and 4.1.3 status announcements. Header and scrolling table regions now accept focus. Verify tab-stop cost at desktop widths, focus visibility below the sticky header, reader announcements from multiple simultaneous errors and custom switch states. Use the visible list alternative when points overlap. Run VoiceOver/Safari, NVDA/Firefox, 200% zoom, 400% reflow, forced colors, reduced motion and real touch before claiming conformance.

**Data and performance.** `proxy.ts` gates routes, `lib/server-api.ts` supplies server reads, and `lib/api.ts` plus SWR handle client requests. Keep the session check separate from data caching. `DashboardShell` patches shared overview data from `useDashboardSSE`. The 60s refresh also reconciles history not present in patches. There are many independent polling intervals. Measure requests per active tab and background traffic before centralizing them. The virtual log list caps the live buffer at 2,000. The changed filter normalizes the query once per pass and checks time boundaries every ten seconds instead of every second. This adds up to ten seconds of expiry latency. `lib/now.ts` stabilizes subscriptions. The desktop sidebar no longer animates two layout dimensions on each toggle. Initial collapsed state still comes from local storage after hydration, so a first-paint shift is possible.

**Measurement limits.** No production latency, Core Web Vitals or sustained stream benchmarks are claimed. Next capture CLS and interaction latency from a cold collapsed-rail reload, React commit counts over a minute of log traffic, and browser memory after repeated map switches. Compare on the same device and fixture. Keep the existing dynamic imports and virtualized list unless a profile shows a regression.

### Impeccable baseline assessment

The product has a recognizable visual system. State integrity fails the release bar because multiple pages inferred healthy or empty outcomes from missing responses. These are review judgments, not a compliance score.

| Dimension | Baseline / 4 | Primary reason |
|---|---:|---|
| Accessibility | 2 | Keyboard, labels, chart roles and target overlap |
| Performance | 2 | Virtualization offset by layout animation, repeated filtering and limited measurements |
| Responsive behavior | 2 | Audit clipping, drawer resize and short dialogs |
| Theming | 3 | Semantic foundation with local color exceptions |
| Implementation integrity | 2 | Conflicting states and duplicated confirmation logic |
| **Total** | **11 / 20** | Significant release work at baseline |

## Visual evidence

| Task | Baseline | Changed build |
|---|---|---|
| Phone audit actions and failed reads | [Before](screenshots/release-review/390-audit-before.png) | [After](screenshots/release-review/390-audit-after.png) |
| Desktop overview density | [Before](screenshots/release-review/1440-home-before.png) | [After](screenshots/release-review/1440-home-after.png) |
| Phone malformed character schema | [Before](screenshots/release-review/390-characters-before.png) | [After](screenshots/release-review/390-characters-after.png) |
| Desktop config request failure | [Before](screenshots/release-review/1440-config-before.png) | [After](screenshots/release-review/1440-config-after.png) |

[Tablet Config with a successful synthetic response](screenshots/release-review/768-config.png) shows the light theme and numeric field. These captures use the repository fixture names and sample data. The clock, stream state and chart timestamps vary.

## Validation and release checklist

### Reproducing the local run

Use an isolated checkout with no live dashboard credentials. From `dashboard/frontend` install with `npm ci` and run `npm run lint`. Start the fixture in its own terminal. It listens on loopback and does not write documentation images in this mode.

```sh
node e2e/capture-docs-screenshots.mjs --mock-only
```

In a second terminal in the same directory build and start the frontend against that fixture. Keep the same API origin at build time and runtime.

```sh
export DUNE_DASHBOARD_API_URL=http://127.0.0.1:18099
export DUNE_ADMIN_TOKEN=mock
npm run build
npm start -- -H 127.0.0.1 -p 18081
```

With Playwright Chromium installed, run the following from a third terminal. The review used installed Chrome via a temporary Playwright config with a 1440 × 900 default viewport. The commands below use the repository Chromium project. Do not point the interactive tests at a real operator account.

```sh
PLAYWRIGHT_BASE_URL=http://127.0.0.1:18081 npx playwright test --project=chromium --workers=1 --reporter=list
```

The seven cases in [release.spec.ts](../dashboard/frontend/e2e/release.spec.ts) exercise drawer resize and focus, Kick and Ban cancellation, resource retry, drift read failure, keyboard audit details, failed backup reads and a failed ban list. Existing tests now wait for hydration, use an actual minimize click and assert the current economy heading and configuration editor. The configuration test supplies file and drift fixtures. Its prior assertions referenced retired copy.

### Accessibility and rendering evidence

- axe-core 4.14.1, WCAG 2 A, 2 AA, 2.1 AA and 2.2 AA tags. The temporary Playwright harness allowed script injection for axe. The separate regression suite used normal app headers. Checks sampled the rendered DOM after navigation, not every async state.
- Across the latest samples for the 63 route/viewport combinations and 30 supplemental fixture combinations at 390, 768 and 1440px, no violations were reported by the selected rules. The set combines checks on successive builds, with affected pages rechecked. Running screenshots concurrently with parallel regression workers caused timeouts. The missing cases were rerun separately.
- [Phone map before](screenshots/release-review/390-players-before.png) and [after](screenshots/release-review/390-players-after.png). Reducing two nested mobile gutters recovered 48 CSS pixels for the plot and cleared the 390px overlap finding. An additional 320px check still reported partially obscured Hagga Rift Lookout and Imperial Testing Station targets in both fixtures. Keep individual locations accessible from Presets. Prioritize point clustering and touch verification before mobile sign-off.
- Neither axe nor synthetic data proves the correctness of offline recovery, backend permissions or notifications. No screen-reader session, physical device lab, live stream soak or production deployment was performed.

### Follow-up order

1. Extend the API fixtures to cover authentication, MFA, per-role responses and action status transitions. Run the critical administrative workflows on an isolated staging cluster. Verify durable success with a new read and verify failure with unchanged server state.
2. Test the 320px map, long localized names, keyboard-only table scrolling, stale drafts and disconnection during save. Require complete keyboard paths for all destructive confirmations and an accessible text alternative for plots.
3. Profile before splitting code. Isolate the highest-cost subscriptions and the largest mutation workflows first. Convert repeated surface and severity styles after coverage protects their states.

### Initial audit build result

| Check | Outcome |
|---|---|
| Production build and TypeScript | Passed with Next 16.5.0 |
| ESLint and Git whitespace checks | Passed |
| Chrome regression suite | 57 passed, 1 existing skip, 0 failed in the final single-worker run. The skip covers administrator creation and removal. |
| Rendered checks | 63 route samples plus 30 supplemental fixture samples across the three primary widths. Two map targets still flagged in the additional 320px check. |
| Release decision | Hold for the staging, accessibility and recovery checks above. Changes are local. |

### Follow-up validation for PR 233

The initial results above describe the earlier build. This pass replaces the skipped administrator test with intercepted create and delete requests and adds route coverage for both themes.

| Priority | Change | Verification |
|---|---|---|
| P1 | Protect character edits during polling, guard unsaved configuration and schedule changes, and show recipients and quantities before staging grants. | Character and config workflows in `e2e/surfaces.spec.ts` and `e2e/release.spec.ts`. A write confirms staging only. The game client loads inventory on login. |
| P1 | Use the signed-in role for write controls and show connection interruptions, active requests and update progress in the shared shell. | A viewer fixture opens the notification panel and follows a shortcut to disabled backup creation. Backend middleware remains authoritative. |
| P2 | Restore the worm, add catalog search and multi-item selection, show comparison and audit records, and make map layers and dashboard selections persistent. | Narrow-screen coverage exercises category switching, favorites, quantity entry, confirmation cancellation and template selection. |
| P2 | Surface service issues, scheduled operations and resource deltas. Add settings search, resets, change review and a role matrix. | The service-order test targets the Services region. Config tests compare the saved and proposed values. |
| P3 | Isolate countdown and update instructions, share access and preference logic, and respect reduced motion in dialogs. | Production build, type check and ESLint. |

The UI suite covers 138 browser cases with a read-only API fixture and intercepted writes. The route tests capture screenshots and assert geometry, theme selection, control bounds and icon size. They do not compare pixels to a golden image. CI runs Chromium against a production build. The local width sweep uses 320, 390, 768 and 1440 CSS pixels. Automated axe checks target the populated character workflow.

Notification history is limited to the last 40 messages in the mounted session and clears on sign-out. The server audit feed supplies longer-lived activity. Character history filters the latest 25 audit events. Alt + Shift + N opens notifications and Alt + Shift + 1 through 6 follow the listed quick links.

No browser fixture performs a real host restart, account change or game inventory write. The checks establish frontend behavior and do not certify a live deployment or WCAG conformance.
