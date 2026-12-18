# Questionnaire design QA

final result: passed

## Visual targets and evidence

Sources:
- `Clean Roomly sleep schedule questionnaire.png`
- `Roommate filters and pet preference editor.png`

Implementation captures:
- `/tmp/room-find-ui/profile-reference-state.png`
- `/tmp/room-find-ui/filters-reference-state.png`
- `/tmp/room-find-ui/filters-mobile.png`

Both desktop references and captures are 1487 × 1058 pixels. Browser CSS viewport
is 1487 × 1058 at deviceScaleFactor 1; no density normalization was needed.
Mobile viewport/capture is 390 × 844 at deviceScaleFactor 1. Sources and matching
implementation captures were opened together in the same comparison tool input.
The native sleep select is open for editing with Early riser selected; the pet
expectation editor has No roommate pets selected with Must-have. These differ
from sample mockup answers because actual stored options take precedence.

## Findings and accepted differences

No actionable P0/P1/P2 findings remain under the requested existing-data and
existing-input constraints.

- Fonts/typography: existing Inter retained. The large section heading, bold row
  labels, saved-answer column, and editor heading preserve the visual hierarchy.
  Full existing question and answer text wraps instead of being truncated.
- Spacing/layout: desktop list/editor proportions and pale editor positioning
  follow the references. Filters display Housing and Lifestyle group headers.
  Mobile uses a focused full-screen editor. No horizontal overflow at widths
  390, 700, 768, 1024, or 1487 pixels.
- Colors/tokens: warm page background, pale green editor and category headings,
  green selected-row outline, dark green primary button and priority selection.
  Keyboard focus has a visible outline.
- Assets: the existing Room Find brand and shared line-icon component are reused
  as requested. No raster assets are required by this questionnaire. Some icons
  are the nearest existing Room Find icons rather than the mockup's exact glyphs.
- Copy/content: Room Find replaces Roomly. Existing questions, answer options,
  category membership, and order take precedence over sample mockup content.
  Pets remain under Lifestyle; personal ownership is never a roommate option.
- Native selects and the cleanliness radio scale remain their original input
  types. This intentionally produces a shorter editor than the mockup's radio
  cards. Priority is inside Filters editors only and hidden for unanswered,
  invalid, or unrestricted preferences. Sleep's actual Flexible answer remains.
- Both personal and roommate answers remain in Profile in their original order,
  so Profile has more rows than the sample image. Cancel is available in addition
  to Save. Navigation links replace the mockup's decorative date.

Focused-region review: the full-size captures made row labels, answer columns,
selected outlines, select focus rings, priority segments, and save/cancel controls
readable. Separate crops were unnecessary; the mobile capture additionally
provided a full-size focused view of the entire pet editor.

## Comparison and verification history

1. The pre-reference implementation had a generic header and separate category
   tabs. It was updated to the four-section Profile header, icon-led answer rows,
   grouped Filters, and pale green editor using the supplied references.
2. Browser-tool access was unavailable. The user authorized direct Playwright;
   the final desktop/mobile captures above resolved the capture blocker.
3. Full-view comparisons found only the intentional product constraints listed
   above. No visual changes were made in response to the final comparison.
4. Browser validation found no application JavaScript errors. An intentional
   HTTP 503 simulation confirmed that save failures retain the draft and display
   an actionable error. Native validation blocks an age below 18. Budget priority
   also waits for the existing cent increment to be valid.
5. Browser back navigation now discards drafts when changing Profile sections.

## Checks completed

- Production build and 33 frontend tests passed.
- 76 relevant backend persistence/matching tests passed during this increment;
  the final frozen-baseline and matching rerun passed all 43 tests.
- Playwright verified priority timing, saved answer/priority restoration,
  cancellation, reload persistence, shared Profile/Filters fields, independent
  habits, No preference and clearing, unchanged recommendations/ranking after
  saving identical inputs, housing persistence, validation and save errors.
- Mobile Tab containment, Escape, focus return, scroll containment, and responsive
  overflow checks passed. Browser Back closes the previous section's draft.
- Backend code, database schema, API contracts, and matching engine are unchanged.

## Follow-up polish

Exact mockup icon shapes and radio-card appearance are intentionally not adopted:
this increment reuses Room Find's components and preserves native input types.

## Connections activity feed

Source visuals are the three desktop, tablet and phone images attached to the Connections brief in chat (1728×910, 1048×1501 and 852×1846 as displayed). The written desktop instructions specify horizontal filters, a heading and right-aligned actions where the first image shows a sidebar. The implementation follows those instructions and retains the existing global header at all widths.

The authenticated All activity captures below use isolated PostgreSQL test accounts. Images are at 1 device pixel per CSS pixel. The supplied images have different aspect ratios and unspecified device density, so the comparison uses layout regions and the app's existing type scale. Names, photos, timestamps and budgets reflect test data.

- [1440×900](docs/connections/1440.png) and [1280×800](docs/connections/1280.png) show a common right edge for actions and a separate time and menu column.
- [834×1194](docs/connections/834.png) and [768×1024](docs/connections/768.png) show buttons below the description and the switch beside the tabs.
- [390×844](docs/connections/390.png), [375×812](docs/connections/375.png) and [320×568](docs/connections/320.png) show four horizontal tabs, a separate read-control row, wrapping headlines and inline request buttons. No tested viewport had horizontal overflow.

Focused checks covered Inter headings and weights, green underline, count badge, mint unread background, circular crops, default silhouette, dot alignment, menu clearance and action labels. Real profile photos and the app's shared type, color and button styles take precedence over the example portraits and larger mockup lettering. No blocking visual issues found.

Chromium checks covered all filters, individual and bulk reads, keyboard menu opening and Escape, refresh persistence, pending counts, request actions, profile and conversation links, and empty states. The first Reply check selected the hidden mobile conversation list preview. Checking the visible thread bubble confirmed navigation. No console errors in the resumed run. Test-only accounts and setup were outside the running development database.

final result: passed

## Discover

Compared the three supplied layouts with Chromium captures of the production build using six isolated Flask recommendation fixtures. Screenshots are in docs/discover, named by viewport width.

| Viewports | Cards per row | Toolbar |
| --- | --- | --- |
| 1920×1080, 1440×900, 1280×800 | 4 | 6 controls |
| 1024×768, 834×1194, 768×1024 | 2 | 3 per row |
| 390×844, 375×812, 320×568 | 1 | 2 per row |

All nine measured 16:9 photos, 48px controls, separated name and score bounds, and zero horizontal overflow. The first mobile pass shortened the city. The final pass wraps it and omits the location chevron at 360px and below. Existing navigation, theme, icon sizing, typography and real photo crops take precedence over the references.

Checked filters, sort choices, resizing, keyboard navigation, removal and reset, saved hearts after reload, detail navigation, pending requests and accepted conversation links. Simulated slow, failed, empty and missing-photo responses and a long first name. Hearts use browser storage scoped by account. The existing January and February move-in cutoffs remain unchanged.

Final result passed in desktop Chromium with responsive viewports.

## Isolated matching lab

Compared Matrix-Explorer.png, Preference-Calculation.png and Agent-Test-Report.png with the running Flask lab in Chrome. The supplied screenshot files were available. The optional HTML preview and archive were absent.

At 1312 × 962 the 40/60 split, thin dividers, serif math, bracketed cells and selected candidate connections follow the references. The additional housing and lifestyle controls are collapsed. The contribution table starts with the five visible habits. The ranking connectors use the same row pitch as the candidate buttons. At 834 × 962 and 375 × 962 the two columns stack. All three views fit without horizontal scrolling. Full-page evidence is regenerated by lab/tests/browser.mjs in /tmp/rfl{1312,834,375}{matrix,feature,agent}.png.

The real questionnaire uses weekly visitor bands and the level-four noise label Sociable. The report capture shows Avery being edited while Sofia is the viewer to check independent selection. The report shows a local simulation with no paid requests. Missing values, no preference and exclusions are separate. Live provider output was not visually verified.

Final result: passed

## Agent testing update

The CLI dashboard replaces the simulation. Checked the dashboard at 1312, 834 and 375 CSS pixels. Verified navigation to the edited-profile test and manual responses at all three widths. A temporary service with a mock SDK completed 15 trials and retained progress after reload. Its Markdown and evidence ZIP were downloaded. No mock runs were saved to the running lab volume. Provider credentials were absent, so paid requests remain unverified.

Final result: passed

## Scenario-first evaluation review

Checked the five fixed scenarios against saved run 20261218T053902Z-2895716c, including all 15 trial tabs. Trial rankings group tied candidates on one line and identify exclusions before reporting overlap and strict pair counts. At 1280px the two profile tables sit side by side. At 375px they stack. Checks at 1360, 834, 375 and 320px found no horizontal overflow. Verified the three-trial custom workflow with a temporary volume and a mocked provider. Reopened each of the five HTML exports as a local file and checked for six candidate comparisons and three trial rankings. No paid calls were made.

Final result: passed
