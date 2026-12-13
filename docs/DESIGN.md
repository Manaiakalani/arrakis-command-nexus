# Arrakis Command Nexus: Design System

A reference for contributors building UI in the Arrakis Command Nexus dashboard.
Built on modern design-system principles, adapted for a Dune-themed
dark-first gaming admin panel.

---

## 1. Design Principles

| Principle | Application |
|-----------|-------------|
| **Clarity over decoration** | Every element must communicate state. No ornamental UI. |
| **Dark-first** | Dark mode is the primary experience; light mode is the alternate. |
| **Density-aware** | Dashboard layouts are information-dense. Use spacing to group, not to fill. |
| **Immediate feedback** | Toast notifications for transient events, inline banners for contextual state. |
| **Accessible** | Minimum 4.5:1 contrast for text, focus-visible rings on all interactive elements. |

---

## 2. Color Tokens

### Semantic Tokens (CSS custom properties)

These use RGB channel format for Tailwind alpha support (`rgb(var(--token) / alpha)`):

| Token | Dark Value | Light Value | Usage |
|-------|-----------|-------------|-------|
| `--th-bg` | `17 21 29` | parchment `253 251 247` | Page background |
| `--th-bg-s` | `12 15 21` | warm sand `247 243 235` | Secondary background |
| `--th-surface` | `24 30 41` | warm white `255 253 250` | Card/panel surface |
| `--th-surface-s` | `29 36 48` | warm sand `247 243 235` | Recessed surface |
| `--th-border` | `57 65 79` | sand border `214 204 186` | Primary border |
| `--th-border-m` | `44 52 66` | light sand `232 224 210` | Muted border |
| `--th-text` | slate-50 `248 250 252` | warm brown-black `41 32 18` | Primary text |
| `--th-text-s` | slate-300 `203 213 225` | warm brown `92 76 52` | Secondary text |
| `--th-text-m` | `163 175 194` | muted brown `105 89 63` | Muted text |

The dark theme uses charcoal surfaces and sand highlights. Light mode uses warm parchment. The semantic tokens in `dashboard/frontend/src/app/globals.css` govern the interface.

`viewport.themeColor` follows the page background: light `#fdfbf7`, dark `#11151d` (`--th-bg`).

### Brand Colors (Tailwind)

```
dune-night:      #020617     Deep background
dune-background: #0f172a     Panel base
dune-panel:      #1e293b     Elevated surface
dune-border:     #334155     Separator
dune-sand:       #fbbf24     Primary accent (amber-400)
dune-amber:      #f59e0b     Secondary accent (amber-500)
dune-ember:      #d97706     Warm accent
dune-spice:      #fb923c     Highlight accent (orange-400)
dune-success:    #10b981     Positive state
dune-warning:    #d97706     Caution state
dune-danger:     #ef4444     Destructive state
dune-text:       #f8fafc     Primary text
dune-muted:      #94a3b8     Subdued text
```

### Status Colors

| State | Color | Glow | Example |
|-------|-------|------|---------|
| Healthy | `bg-emerald-400` | `shadow-[0_0_12px_rgba(16,185,129,0.85)]` | Server running |
| Degraded | `bg-amber-400` | `shadow-[0_0_12px_rgba(245,158,11,0.85)]` | High memory |
| Offline | `bg-red-500` | `shadow-[0_0_12px_rgba(239,68,68,0.75)]` | Service down |
| Starting | `bg-sky-400` | `shadow-[0_0_12px_rgba(56,189,248,0.75)]` | Container boot |

---

## 3. Typography

- **Font family:** Inter (variable), system-ui fallback
- **Headings:** `text-2xl font-semibold text-th-text` (page title). The shell already renders the server name as the document `h1`; page titles should be `h2`.
- **Section headings** use a single descriptive heading with `text-lg` or `text-xl`. Keep supporting information below it.
- **Body:** `text-sm text-th-text-s`
- **Muted:** `text-sm text-th-text-m`

---

## 4. Component Patterns

### Panel (`.glass-panel`)
```css
rounded-xl border border-th-border/70 bg-th-surface
box-shadow: 0 2px 5px rgba(0, 0, 0, 0.08);  /* dark */
box-shadow: 0 20px 60px -24px rgba(133, 117, 90, 0.18);     /* light */
```

### Metric Card (`.metric-card`)
Keep secondary metrics within a single panel. On Overview the four top-line metrics are links to the relevant operator pages.

### Primary Button (`.dune-button`)
```
rounded-lg border border-transparent bg-th-accent
text-sm font-semibold text-th-bg
enabled:hover:brightness-110
active:scale-[0.97]
focus-visible:ring-2 ring-th-accent
```

### Muted Button (`.dune-button-muted`)
Same shape, neutral colors: `border-th-border bg-th-surface-s/70`.

### Input (`.dune-input`)
```
rounded-xl border border-th-border bg-th-surface-s/70
px-4 py-2.5 text-sm
focus:border-amber-400/60 focus:bg-th-surface
focus-visible:ring-2 ring-th-accent
```

### Badge
```tsx
<span className="inline-block rounded-md border px-2 py-0.5 text-xs font-medium
  bg-amber-500/20 text-amber-400 border-amber-500/30">
  Label
</span>
```

Variant colors follow the action palette (red for destructive, green for positive, etc.)

---

## 5. Layout

### Sidebar Navigation
- Organize all 19 destinations under Monitor, Community, Server and Administration. Include common operator verbs in each destination’s search keywords.
- Enter opens the first match. Escape clears a search before it closes the drawer.
- Change rail width and main margin together without animating layout. The mobile drawer translates. Restore focus when closing and release background inertness at desktop width.
- Collapsible rail (`w-[4.5rem]` collapsed, `17rem` expanded)
- Collapse persists in `localStorage` (`arrakis-sidebar-collapsed`); `[` toggles it
- Minimize control at the bottom of the rail in addition to the header chevron
- Icons from `lucide-react`
- Active link uses `bg-amber-500/15 text-th-accent`
- Server health indicator dot in the logo area (not a second labeled Healthy panel; the header chip is the readable status)

### Header chrome
The world name anchors the header. At wide widths player count, health, region, stream state and account controls share one row. On small screens, the status group moves to its own scrollable row. Keep health and stream state distinct.

### Overview
Reserve the illustrated horizon for the server summary. Keep labels and numbers on the solid surface. On phones the landscape sits above the readings. Service status is visible at rest. Use disclosure rows for secondary data and controls, with confirmation for interruptions. Show readiness failures expanded. Link directly to the management page from each section.

### Scrollbars
Thin overlay bars (`8px`, transparent track). Thumb is invisible until the overflowing surface is hovered or focused so Windows does not paint a 16px classic bar over the glass chrome. Do not set `scrollbar-gutter: stable` — it reserves a dead strip even when the thumb is hidden.

### Page structure

Use `px-gutter` on the shell, `space-y-section` or `gap-section` between groups and `p-panel` within panels. Header, body and footer rows use the same `px-panel` inset.

| Width | Gutter | Section gap | Panel inset |
| --- | --- | --- | --- |
| Below 640px | 16px | 16px | 14px |
| 640–1023px | 24px | 20px | 16px |
| 1024px and up | 32px | 20px | 20px |

Compact mode reduces panel insets and section gaps to 12px. Keep touch controls at least 44px square. Use the saved accent for selection and primary actions through `--th-accent`. Keep health and warning colors independent.

```tsx
<div className="space-y-section">
  <PageTitle title="Backups" hint="Create a snapshot before maintenance." />
  <section className="glass-panel p-panel">...</section>
</div>
```

---

## 6. Feedback Patterns

### Toast Notifications
Global toast system via `<ToastProvider>`. Import with:
```tsx
import { useToast } from '@/components/ToastProvider';
const { toast } = useToast();
toast('Item granted successfully', 'success');
toast('Failed to save configuration', 'error');
```

Variants: `success` | `error` | `info` | `warning`
- Auto-dismiss after 5 seconds
- Renders bottom-right, stacked
- Slide-in animation

### Inline Feedback
For contextual form feedback (e.g., grant result near the grant form):
```tsx
{result && (
  <div className={`mt-2 rounded-lg border px-3 py-2 text-sm ${
    result.tone === 'success'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
      : 'border-red-500/30 bg-red-500/10 text-red-400'
  }`}>
    {result.message}
  </div>
)}
```

### When to Use Each
| Scenario | Pattern |
|----------|---------|
| Network error | Toast (error) |
| Action success (save, grant) | Toast (success) + inline |
| Form validation error | Inline only |
| Background event (player joined) | Toast (info) |
| Loading data | Skeleton or spinner, never a toast |

---

## 7. Motion

| Token | Value | Usage |
|-------|-------|-------|
| `--duration-fast` | 150ms | Button press, hover |
| `--duration-normal` | 200ms | Input focus, panel transitions |
| `--ease-out-expo` | `cubic-bezier(0.16, 1, 0.3, 1)` | Smooth deceleration |

Animations:
- `animate-float` - Gentle 4s bob for status indicators
- `animate-shimmer` - Loading skeleton sweep
- `animate-pulse-slow` - 2s breathing for ambient state
- `active:scale-[0.97]` - Tactile press on all buttons

Respect `prefers-reduced-motion` by disabling decorative animation (float, shimmer, pulse, dialog enter). Keep short color and focus transitions so state-change feedback remains.

---

## 8. Data Tables

Give each scrollable table wrapper a keyboard stop, region role and task-specific accessible name. Put a button with `aria-expanded` in expandable rows. Preserve table semantics.

### Feedback and confirmation

- Reserve zero counts and empty messages for successful reads. Include the affected resource, a persistent message and a local retry on failure. Use `ApiError` for request failures and `ToastProvider` for brief action feedback.
- Use `ConfirmDialog` for decisions and the shared `Modal` for custom forms. Mount only while open. Supply a labelled heading, an explicit Cancel action and a meaningful commit label. Keep the least destructive action first in confirmation dialogs.
- Give charts with controls a labelled group and use `aria-pressed` for the selected range. Keep decorative marks out of the accessible name.

### Table example

```tsx
<table className="w-full text-sm">
  <thead>
    <tr className="border-b border-th-border-m text-th-text-m">
      <th className="px-4 py-3 text-left font-medium">Column</th>
    </tr>
  </thead>
  <tbody className="divide-y divide-th-border-m/80">
    <tr className="cursor-pointer transition-colors hover:bg-th-surface-s/70">
      <td className="px-4 py-3 text-th-text-s">Value</td>
    </tr>
  </tbody>
</table>
```

- No zebra striping; use `hover:bg-th-surface-s/70` for row highlight
- Clickable rows use `cursor-pointer`
- Wrap in `overflow-hidden rounded-xl border border-th-border bg-th-surface/70`

---

## 9. Responsive Behavior

- Below `lg` the rail is a drawer at most `17rem` wide, always with labels, even if the desktop rail is minimized. Players and health stay in view; the region chip scrolls if the row is wider than the screen. The drawer leaves a visible strip of the page so the backdrop can close it.
- Summary cards: `grid-cols-2 sm:grid-cols-4`
- Tables scroll horizontally on mobile (`overflow-x-auto`)
- Touch target minimum: 44px

---

## 10. Accessibility

- All interactive elements have `focus-visible:ring-2 focus-visible:ring-th-accent`
- Toast container uses `aria-live="polite"` and `role="alert"`
- Status dots include `aria-label` text
- Color is never the only indicator of state (always paired with text or icons)
- Form inputs have associated labels
- Error boundaries catch and display render failures gracefully

## 11. Dashboard interaction and regression checks

Use Ctrl+K or ⌘K to open page search. Up and Down move between results, and Enter opens the focused link. Keep destructive actions in their own confirmation dialogs. Keep the recipient visible when reviewing a grant. Saved presets may contain a name, template IDs and quantities. Never include account or delivery identifiers.

Keep the header and main content aligned. Default gutter, panel inset and top spacing measure 16/14/16px at 320px, 24/16/20px at 768px and 32/20/20px at 1440px. Use the existing CSS tokens in compact mode. Table headers stay visible within their scroll area. Preserve the semantic table when adapting rows for phones.

From `dashboard/frontend`, use the populated read-only preview described in [UI-REVIEW.md](UI-REVIEW.md). Point `PLAYWRIGHT_BASE_URL` at its production build.

- Run `DASHBOARD_PREVIEW=1 npx playwright test --project=chromium --workers=2` for route checks, workflows and performance. Inspect the render-budget attachment for the longest main-thread task. Time varies with machine load, so it is diagnostic only.
- Run `npm run test:visual` with Chrome on macOS for the committed reference images. The preview defaults to port 18082. Each component is captured at 375px and 1440px in dark mode and 820px in light mode, at device scale 1. Each comparison allows 0.1% differing pixels at a per-pixel threshold of 0.12. Rendering varies across platforms, so these comparisons are separate from Linux CI.
- Inspect failures in `test-results/visual`. After approving an intentional change, regenerate just the relevant examples with a command such as `npm run test:visual -- --grep 'quick grants' --update-snapshots`. Review the PNG changes before committing them.
