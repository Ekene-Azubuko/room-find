# UI consistency audit

Discovery is the visual reference. The existing Inter font, green/mint palette,
icons, page content, routes, and API calls are retained. No backend logic or
new dependencies were introduced. Pre-existing uncommitted work was preserved.

## Findings and fixes

- Profile and Filters used a 68px public header with 24px side padding, while
  Discovery used a sticky 76px header with 32px padding. Profile also replaced
  the main navigation with onboarding controls. All authenticated routes now
  share one persistent `ApplicationLayout` and `DiscoverHeader`; profile steps
  live in a separate content navigation below it.
- Profile/Filters had warm backgrounds, off-white cards, and a separate dark
  green. Their recurring surfaces, borders, focus rings, and selection colors
  now use Discovery's shared tokens in `styles.css`.
- Active navigation borders changed the vertical space available to link labels.
  All links now reserve the same border space. `scrollbar-gutter: stable` reserves
  scrollbar space, preventing horizontal shifts on platforms with classic scrollbars.
- Header height was duplicated in Discovery and Chat, including an inaccurate
  mobile Chat offset. Both now use `--header-height` (76px desktop, 113px mobile).
  The Chat stylesheet no longer overrides the shared navigation gap.
- Recurring content gutters, bounded page widths, page-title sizes, card radii,
  shadows, input sizes, and button radii use shared variables. Neutral buttons
  have an explicit white fill instead of the browser's gray default.
- The budget editor inherited a three-column grid intended for two inputs and a
  separator, but contains only two labeled fields. It now uses two equal columns.
- The persistent account menu closes after route navigation; profile/filter menu
  entries expose their active state. The sticky question editor clears the header.

Intentional differences remain: Discovery has a filtering sidebar, Chat has a
conversation pane and distinct message bubbles, mobile question editing uses a
full-screen editor, and public landing/authentication pages retain their public
header. Their existing content layouts were not replaced.

## Browser checks

Chrome was used because the in-app browser host was unavailable. Desktop captures
used the same unchanged window (approximately 1920 × 887 page area); mobile
captures used Chrome's responsive viewport at 390 × 844. Screenshots were saved,
inspected, and compared together. Crops remove desktop/browser chrome; originals
remain in `/tmp/room-find-ui-audit/`.

| Step | Surface | Result |
| --- | --- | --- |
| 1 | Discovery | Shared shell aligned on desktop/mobile; mobile filter expansion and collapse worked. |
| 2 | Profile | Shared shell aligned on desktop/mobile; Housing, Lifestyle, and Review were also visited and captured on mobile. |
| 3 | Filters | Shared shell aligned; opening and cancelling the budget editor worked; equal-width fields verified after the final fix. |
| 4 | Connections | Shared shell aligned on desktop/mobile; existing pending request and empty sections rendered. |
| 5 | Messages / Chat | Shared shell and empty conversation state rendered on desktop/mobile. No accepted conversations existed, so sending and populated threads were not browser-tested. |
| 6 | Roommate detail | Shared shell aligned on desktop/mobile; existing compatibility and housing data rendered. |
| 7 | Landing, Login, Registration | Source reviewed; Login was reached before signing in. A complete post-change visual pass on public pages remains outstanding. |
| 8 | Settings | No Settings route exists. |

The desktop comparison was captured before the last small token refinements to
page-title sizes, card radii, neutral button fills, and input dimensions. Profile
and Filters were subsequently rechecked on mobile with those refinements, and the
budget editor was captured again after its grid correction. Browser resets and
native-pipe/host failures blocked a final full desktop/public-page pass and the
additional 320px check; these are not reported as passed.

![Desktop comparison](ui-consistency/desktop-comparison.jpg)

![Mobile comparison](ui-consistency/mobile-comparison.jpg)

![Final equal-width budget fields](ui-consistency/budget-editor.jpg)

## Validation and limits

- `npm run build --prefix frontend`: passed after the final CSS fix.
- `npm test --prefix frontend`: all 33 existing tests passed after the shared-layout
  change. The suite printed Vite HMR port warnings but no test failures.
- `git diff --check`: passed after whitespace cleanup.
- Rebuilt and restarted only the local Docker frontend at `localhost:3000`.
- No profile values were saved, requests withdrawn, or messages sent during checks.
- These screenshots demonstrate visual continuity at the tested sizes, not full
  accessibility compliance or exhaustive functional coverage. Focus visibility and
  editor cancellation were observed; screen-reader and complete keyboard testing
  remain outside this verification pass.
