# Desktop UI v2 Plan — Review & Recommendations

**Reviewed:** `ludo-3077-desktop-ui-v2-plan.md` (Locked decisions, 2026-12-14)
**Method:** Every load-bearing claim checked against the current tree in `apps/web`.
Line refs below are `apps/web/...` unless stated.

## Verdict

Direction is right; the plan is written as greenfield but ~40% already exists in
v1 form (`DesktopLobbyHub`, `CommandDeckShell` v1, `useDesktopLandingGate`,
`desktop.css`, desktop branch of `SpectatorHUD`). The risk in this plan is not
visual — it is **state plumbing in the ~1,400-line `app/page.tsx`**, queue
lifecycle, the portal-based panel shell, and layout math at 1024px. Do not
start Phase 1 until the blockers below are decided. Add a Phase 0.

---

## 1. Claim audit (verified against tree)

| Plan claim | Reality | Evidence |
|---|---|---|
| `DesktopAppShell` is the new frame | Does not exist. Dashboard on desktop still renders mobile `HeaderNavPanel` + `FooterNavPanel`; `DesktopLobbyHub` is a wrapper column (480px left, `max-width:1140px`) around `GameLobby` | `app/page.tsx:900,953,930`; `app/styles/desktop.css:172-203` |
| CommandDeck v2 to build | v1 exists and is already wired: `Board` renders it when `isDesktop && desktopDeck` | `app/components/Board.tsx:1214-1254`; `app/components/desktop/{CommandDeckShell,Header,LeftWing,Console,RightWing}.tsx` |
| Spectator right wing is blank | **True.** Desktop spectating passes an empty `externalRightWing` spacer; the real `SpectatorHUD` floats as a fixed overlay (`lg:w-[332px]`, z-120) on top | `app/page.tsx:1100,1186-1195`; `app/components/SpectatorHUD.tsx:616` |
| `.token-hotkey-badge` is 9px | **True** | `app/styles/desktop.css:130` (`font-size: 9px`) |
| Emoji / `animate-pulse` in desktop chrome | **True, worse than stated:** `⚡🛡️🌀💣` power slots, `🎲` roll button, `💡` advice card, `⚙️`/`👁️` header, quick-phrase emojis, raw `<button>` throughout the wings | `CommandDeckLeftWing.tsx:29-34,246`; `CommandDeckConsole.tsx:79`; `CommandDeckHeader.tsx:123,152`; `DesktopLobbyHub.tsx:188`; `CommandDeckRightWing.tsx:44-51` |
| Overview lives at `/about` | `/about` exists but is a separate SEO doc page (`ArenaDocShell` + `AboutContent`), not `DesktopLandingPage` | `app/about/page.tsx:11-23` |
| Lift `useLobbyLaunch` + `useMatchmaking` into one provider | `useLobbyLaunch` lives inside `GameLobby` (takes page-owned setters); `useMatchmaking` lives inside `QuickMatchPanel`. `TeamUpContext` is *already* app-level via `ArenaProviders` | `GameLobby.tsx:118-130`; `QuickMatchPanel.tsx:108`; `ArenaProviders.tsx:6,18` |
| Stake presets `Free,500,1k,10k,100k,1M` | Actual ladder goes to **10M** and includes 5M/1.5M; fee defaults are balance-derived (`suggestedEntryFee`) | `hooks/useMatchmaking.ts:12`; `GameLobby.tsx:49-65` |
| Panels upgrade via `GamePanelShell.desktopMode` | Most panels use the shell, but `WalletPanel` and `MessagesPanel` do **not** appear as shell consumers — they need their own audit before "route into drawer" | grep `GamePanelShell` in `app/components` (57 hits; Wallet/Messages absent) |
| Gates listed in Phase 5 | Exist, but `visual:diff`, `check:reduce-motion`, `bench:css` are missing from the plan; root `check:gates` does not include `ui-tokens`/`ui-contract` | root `package.json:23,57-62,390-392` refs in `DESIGN.md:381-392` |

What the plan gets right and should keep: locked decisions 1/2/4, token-only
styling (matches `DESIGN.md` §4), 10px floor, compositor-only motion, docked
spectator fix, and removing the duplicate header concept.

---

## 2. Blockers — decide before Phase 1

### B1. `page.tsx` owns all shell state; DesktopAppShell cannot be "pure layout"
`selectedMode`, `playerCount`, `betAmount`, `onboarded`, `appState`, `activeTab`
(Tab union at `page.tsx:92`) are local to `ArenaPageContent`. The plan invents a
second vocabulary (`activeSection`: rankings/missions vs existing
`leaderboard`/`mission`/`arena`). **Recommendation:** keep the existing `Tab`
union + `toggle()/closeTab()` semantics as the shell's single source of truth;
add a mapping table (nav item → Tab) in the plan. `DesktopAppShell` receives
state via props/context from `ArenaPageContent`, it does not re-own it.
PanelErrorBoundary wrapping (`page.tsx:964+`) and `RejoinMatchModal` must
survive the migration explicitly.

### B2. Hydration flash: `useIsDesktop()` starts `false`
First paint always thinks "mobile" (`hooks/useIsDesktop.ts:8`), so a desktop
shell mounted by JS will flash the mobile header/footer — and today the
landing gate has the same shape (`useDesktopLandingGate` effect-only).
**Recommendation:** chrome visibility must be CSS-driven (`@media (min-width:
1024px) and (pointer: fine)` hides Header/Footer, shows shell placeholders)
and JS `matchMedia` used only for behaviour (hotkeys, deck mount). Add a
skeleton/`invisible-until-hydrated` rule for the shell root. Also decide the
splash: `BootSequence` still gates first paint (`page.tsx:847-856`, min dwell
600ms / cap 2.5s). "Boot straight into client" ≠ "no splash" — say which.

### B3. Background queue semantics are underspecified — and partly contradictory
- `useMatchmaking` **cancels the search on unmount** (`useMatchmaking.ts:728-739`)
  and on `beforeunload` (`:711-714`). Lifting the hook fixes workspace-switch
  survival, but tab-close cancellation remains (correctly). The plan must state:
  *survives workspace switch, not tab close/reload* (reload relies on
  `/api/matches/active` + `RejoinMatchModal`, which the plan never mentions).
- Exactly **one** instance may exist. Today `useMatchmaking` is inside
  `QuickMatchPanel` (mounted by `GameLobby`). If `DesktopPlayCenter` mounts its
  own while `GameLobby` stays mounted on mobile, tickets diverge. Mount
  `MatchQueueProvider` once (in `ArenaProviders`, next to `TeamUpProvider`),
  have both `GameLobby` and `DesktopPlayCenter` consume it. The provider needs
  `selectedMode/playerCount/betAmount/setWager...` — those live in `page.tsx`
  (B1), so the provider signature must be designed, not assumed.
- **Matched-while-browsing policy (missing):** ticket assignment carries
  `join_deadline_at` (`useMatchmaking.ts:36,92`). A pill that quietly fills
  while the user is in Market can expire their seat. Specify escalation:
  sound + pill pulse at T-15s, auto-navigate (or modal) at deadline, and what
  happens to the reserved vault stake (`vault.ensureVaultAndReserve`) on miss.
- `useLobbyLaunch` hunt timers/hybrid-fill state (`:336-361`) must move with
  the provider, including `reservedTeamUpRef` stake release on cancel.

### B4. Guest auto-entry conflicts with the onboarding model
Plan: auto `enterGuest()` + skip `FirstRunSetupPanel`. Reality: `isConnected`
already includes guests (`hooks/useCurrentUser.ts:61-62`), but `onboarded` is a
per-device flag (`page.tsx:182,888-889`) and guest→wallet triggers
`migrateGuestStash`. Silently creating a guest identity on every desktop visit
then connecting a wallet mid-session is a data-migration edge case.
**Recommendation:** don't auto-enter guest. Render the shell in browse mode
(`isConnected=false`), let existing `useGuestWall.guard()` (`GuestWallContext`)
gate actions — every panel already calls it — and enter guest only from an
explicit "Play as guest" CTA. Paid tiers (>0 wager) disabled for guests in the
stake bar; compliance gate (`useComplianceConsent`) stays wallet-only.

### B5. Z-index / stacking is currently incoherent; the plan adds another layer
Today: `.command-deck-root` is `position:fixed; inset:0; z-20`
(`desktop.css:16-28`), `GamePanelShell` portals to `document.body` at z-110,
`SpectatorHUD` z-120, plan's drawer z-220. Mounting the deck "inside" the
shell stage requires removing its fixed positioning (height math:
`calc(100dvh-56px)` minus stage padding) and defining **one z-scale token set**
in `desktop.css` (shell < drawer < modal < wallet-guard). Also: the deck's
Leave must route through the existing quit-warning flow
(`desktopDeck.onRequestExit → setShowQuitWarning`, `page.tsx:1260`), not
`onExitMatch` directly (except winner/spectator cases, `Board.tsx:1230`).

### B6. Drawer + hotkeys + Escape stack
`useDesktopHotkeys` already guards typing in inputs (`:39-61`) — keep that,
credit it in the plan. But Escape currently means `onOpenSettings || onExitMatch`
(`CommandDeckShell.tsx:92`). With a drawer open over a match, Escape must close
the drawer first, then the power inspection popover, then (last) settings/leave.
Specify an explicit Esc stack. Also `GamePanelShell` ducks all audio on mount
(`pushModalDuck`) — opening a Wallet drawer mid-match will duck match audio;
decide if drawers duck or only modals do. Drawer needs focus trap + focus
return to the TopBar trigger (a11y), which the plan doesn't mention.

### B7. Spectator: two chat systems, not one blank wing
`CommandDeckRightWing` chat rides `ludo-chat` events (TeamUp relay);
`SpectatorHUD` chat rides Supabase `chat-<roomCode>` broadcast
(`SpectatorHUD.tsx:380-387`). Docking the HUD into the wing must pick the
spectator channel and render **only** the HUD in spectator mode (delete the
empty-spacer hack at `page.tsx:1100` and stop rendering the overlay instance
on desktop). The HUD's drag/collapse/mobile-tab machinery (`:201-238,702-725`)
must be bypassed cleanly by the `variant="docked"` path — not hidden with CSS.

### B8. Layout math at 1024px does not close (biggest visual flaw)
At 1024px: rail 68 + left wing 288 + right wing 340 + gaps/padding ≈ 240px of
board — unplayable (Ludo needs ≳480px). Even 1280px is borderline (~496px).
The plan only collapses the rail. **Recommendation — CommandDeck tiers:**
≥1600px full 3-column (288/340); 1280–1599px slim wings (~240/300);
<1280px board-first with wings as toggleable overlays/drawers (use container
queries, not viewport breakpoints, since the stage width is what matters).
Similarly the 420px drawer at 1024px covers 41% of the screen over the board —
in-match it should overlay the right-wing zone, not the board centre.

---

## 3. Phase-by-phase recommendations

**New Phase 0 — Audit & baselines (≈2–3 days, do not skip)**
- Desktop screenshots at 1024/1280/1440/1920 × 3 themes; add desktop scenes to
  `scripts/visual-diff.mjs` (current scenes are mobile-only) and commit baselines.
- Burn-down inventory: raw `<button>`/emoji/`animate-*` sites under
  `components/desktop/*` (they will trip `check:ui-contract`/tokens on edit).
- Panel inventory: which panels use `GamePanelShell` vs own fixed containers
  (Wallet, Messages first).
- Written decisions: Tab↔nav mapping (B1), guest policy (B4), matched-while-
  browsing escalation (B3), z-scale (B5), Esc stack (B6).

**Phase 1 — Shell chrome, CSS-first**
- Ship TopBar+Rail as CSS visibility over the existing dashboard branch before
  moving any state; prove `visual:diff` mobile = 0. Keep `DesktopLobbyHub`
  until Phase 2 replaces it — don't delete it in Phase 1.
- `MatchQueueProvider` is the riskiest item: its own PR, with fake-timer tests
  (search survives workspace switch; cancel releases stake; deadline escalation).
  Mount in `ArenaProviders`; `TeamUpContext` stays where it is.
- Rail breakpoints: expanded 208px only ≥1440px, icon 68px below (plan's 1280
  threshold starves the board, see B8). Icon rail needs `aria-label`s +
  visible focus, tooltips alone are not enough.

**Phase 2 — PlayCenter: reuse, don't rebuild**
- Extract from `GameLobby` rather than rewriting: `EntryFeeKnob`/
  `DaybreakFeePicker`, `LobbyCommandDeck`, `DeploymentModeRail`, and the
  `suggestedEntryFee` logic. Stake presets must come from the existing
  `FEE_PRESETS` ladder (`useMatchmaking.ts:12`), not a hardcoded list.
- `DesktopSquadStage` should restyle `TeamUpMatchPanel`'s seat grid inline
  (extract the content from its shell) — seating/team logic (`TEAM_PAIRINGS`,
  Green+Blue vs Red+Yellow) must not fork. "Practice" is not a matchType; model
  it as bot/pass-play flags orthogonal to formation.

**Phase 3 — Panels: `desktopMode` is a structural branch, not a class**
- `GamePanelShell` portals to `document.body` (`GamePanelShell.tsx:163`).
  Workspace mode must render in-flow (no portal, no backdrop, no drag handle,
  ignore `maxWidthPx`); drawer mode keeps the portal. The mobilejustify-centre
  fixed geometry must be fully bypassed, and both paths need tests.
- Marketplace master-detail is a state refactor, not just layout:
  `MarketplaceInspectView`/`SellView` are currently swapped views
  (`MarketplacePanel.tsx:611,637`); the inspector needs `selectedItemId` state
  lifted so grid clicks update it in place.
- Roll out one panel as the template (Marketplace), then Arena → Clan →
  Rankings → Missions. Keep `PanelErrorBoundary` per panel.

**Phase 4 — CommandDeck v2**
- **Reuse `PowerInventoryDock` directly in the left wing.** It already has SVG
  emblems, per-item expiry rings, inspection popover, reduced-motion handling
  (`PowerInventoryDock.tsx:23-41`). The plan's "SVG Power Armory" reimplementation
  in `CommandDeckLeftWing` (emoji slots, count-only, no expiry) should be
  deleted, and the mobile dock hidden inside `.command-deck-stage` via the same
  pattern already used for `.match-footer` (`desktop.css:112-115`). Verify
  where `Board` mounts the dock so it isn't double-mounted.
- Console: use `<Button>` + `ActionDice`; kill the raw button + `🎲`
  (`CommandDeckConsole.tsx:72-83`). Check Space double-activation when the
  Roll button itself has focus (keydown hotkey + keyup click).
- Don't "remove `CommandDeckHeader`" blindly: fold it into `DesktopTopBar`'s
  in-match mode (room/mode badges, escrow pool, stream toggle, connection,
  Leave→quit-warning). Two 56px headers = 112px of lost board height.
- CTF left-wing status: confirm the flag-carrier fields exist on `GameState`
  before speccing the badge.

**Phase 5 — Overview & gates**
- Keep `/about` as the SEO doc page; the rail "Overview" is a `?tab=overview`
  workspace adapted from `DesktopLandingPage`, with a link out to `/about`.
  Don't move the landing wholesale and lose the doc route.
- Add to the gate list: `visual:diff` (new desktop baselines, prod build),
  `check:reduce-motion`, `bench:css`, `check:gates`, contrast for the 3077
  pairs, plus a Playwright keyboard-only pass (hotkeys, Esc stack, drawer
  focus) and a coarse-pointer 1024px pass (iPad → mobile fallback is intended;
  verify it actually falls back cleanly mid-session on resize/orientation).

---

## 4. Items the plan doesn't mention at all

- `RejoinMatchModal` / host-migration / kicked states inside the new shell.
- Notifications (`BurnPanel`/feed) placement in TopBar vs rail badges.
- `NetworkAutoSwitcher` (chain 84532 enforcement) — invisible in the TopBar spec.
- Wallet-guard priority: `SignWaitModal` must outrank drawer and deck (z-scale, B5).
- Deep-link hygiene: `?s=` invite secret must be stripped from URL/history on
  load (existing `useLobbyLaunch.ts:231` does this — preserve in provider).
- Sound ducking for drawers vs modals (B6); `PresenceManager`/`AudioDriver`
  mount points in the shell.
- Root `AGENTS.md` still describes the pre-monorepo layout (`app/page.tsx`);
  update it alongside Phase 1 so the next plan doesn't re-derive paths.

## 5. Recommended sequence

Phase 0 audit → 1a shell chrome (CSS-first, no state moves) → 1b
`MatchQueueProvider` (own PR + tests) → Phase 2 PlayCenter (reuse GameLobby
parts) → Phase 3 panels (Marketplace template first) → Phase 4 CommandDeck
responsive tiers + docked spectator → Phase 5 overview + full gates.
Gate every phase with `visual:diff` on a production build.
