import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  EDGE_SLOP_PX,
  HORIZONTAL_DRAG_CANCEL_PX,
  TACTILE_PROFILES,
  TactileGestureController,
  isPointInsideSloppedRect,
  parseComputedScale,
  resolveTactileProfile,
} from "@3077/engine/tactilePress";
import {
  HAPTIC_COOLDOWN_MS,
  fireHaptic,
  resetHapticCooldownForTest,
  resolvePressHapticMs,
  triggerPressHaptic,
} from "@3077/client/haptics";
import { SoundEngine } from "@3077/client/audio/SoundEngine";

const ROOT = process.cwd();

describe("tactilePress profile & math helpers", () => {
  it("resolves profiles with explicit opt-in overriding disabled scopes", () => {
    assert.equal(resolveTactileProfile(null, false), "tactile");
    assert.equal(resolveTactileProfile(undefined, false), "tactile");
    assert.equal(resolveTactileProfile("hero", false), "hero");
    assert.equal(resolveTactileProfile("subtle", false), "subtle");
    assert.equal(resolveTactileProfile("none", false), "none");

    // Inside data-press-scope="none"
    assert.equal(resolveTactileProfile(null, true), "none");
    assert.equal(resolveTactileProfile("tactile", true), "tactile");
    assert.equal(resolveTactileProfile("hero", true), "hero");
    assert.equal(resolveTactileProfile("none", true), "none");
  });

  it("parses computed CSS scale values safely", () => {
    assert.equal(parseComputedScale(null), 1);
    assert.equal(parseComputedScale("none"), 1);
    assert.equal(parseComputedScale("1"), 1);
    assert.equal(parseComputedScale("1.05"), 1.05);
    assert.equal(parseComputedScale("0.94 0.94"), 0.94);
    assert.equal(parseComputedScale("invalid"), 1);
    assert.equal(parseComputedScale("-0.5"), 1);
  });

  it("expands resting rect by EDGE_SLOP_PX for Touch-Up-Inside hit-testing", () => {
    const rect = { left: 100, top: 200, right: 200, bottom: 244 };
    assert.equal(isPointInsideSloppedRect(150, 220, rect), true);
    assert.equal(isPointInsideSloppedRect(100 - EDGE_SLOP_PX, 200 - EDGE_SLOP_PX, rect), true);
    assert.equal(isPointInsideSloppedRect(200 + EDGE_SLOP_PX, 244 + EDGE_SLOP_PX, rect), true);
    assert.equal(isPointInsideSloppedRect(100 - EDGE_SLOP_PX - 1, 220, rect), false);
    assert.equal(isPointInsideSloppedRect(150, 244 + EDGE_SLOP_PX + 1, rect), false);
  });

  it("defines distinct intensity profiles for hero, tactile, and subtle", () => {
    assert.ok(TACTILE_PROFILES.hero.scale < TACTILE_PROFILES.tactile.scale);
    assert.ok(TACTILE_PROFILES.tactile.scale < TACTILE_PROFILES.subtle.scale);
    assert.ok(TACTILE_PROFILES.subtle.scale < 1);
  });
});

describe("TactileGestureController state machine", () => {
  const rect = { left: 100, top: 100, right: 200, bottom: 148 };

  it("completes a standard press and Touch-Up-Inside release without suppressing click", () => {
    const ctrl = new TactileGestureController<string>();
    assert.equal(
      ctrl.pointerDown({
        target: "btn-1",
        pointerId: 1,
        profile: "hero",
        restingRect: rect,
        clientX: 150,
        clientY: 124,
      }),
      "press-in",
    );
    assert.equal(ctrl.pointerMove(1, 160, 130), "none");
    const up = ctrl.pointerUp(1, 160, 130);
    assert.equal(up.effect, "spring-out");
    assert.equal(up.target, "btn-1");
    assert.equal(ctrl.current, null);
  });

  it("springs back on drag-out and suppresses click when released outside", () => {
    const ctrl = new TactileGestureController<string>();
    ctrl.pointerDown({
      target: "btn-2",
      pointerId: 1,
      profile: "tactile",
      restingRect: rect,
      clientX: 150,
      clientY: 124,
    });
    // Drag past EDGE_SLOP_PX
    assert.equal(ctrl.pointerMove(1, 200 + EDGE_SLOP_PX + 5, 124), "spring-out");
    // Release outside
    const up = ctrl.pointerUp(1, 200 + EDGE_SLOP_PX + 5, 124);
    assert.equal(up.effect, "spring-out-and-suppress-click");
    assert.equal(up.target, "btn-2");
  });

  it("re-engages press-in if pointer re-enters resting rect before release", () => {
    const ctrl = new TactileGestureController<string>();
    ctrl.pointerDown({
      target: "btn-3",
      pointerId: 1,
      profile: "tactile",
      restingRect: rect,
      clientX: 150,
      clientY: 124,
    });
    assert.equal(ctrl.pointerMove(1, 250, 124), "spring-out");
    assert.equal(ctrl.pointerMove(1, 150, 124), "press-in");
    const up = ctrl.pointerUp(1, 150, 124);
    assert.equal(up.effect, "spring-out");
  });

  it("cancels and suppresses click on scroll", () => {
    const ctrl = new TactileGestureController<string>();
    ctrl.pointerDown({
      target: "btn-4",
      pointerId: 1,
      profile: "subtle",
      restingRect: rect,
      clientX: 150,
      clientY: 124,
    });
    const canceled = ctrl.cancel("scroll");
    assert.equal(canceled.effect, "spring-out-and-suppress-click");
    assert.equal(canceled.target, "btn-4");
    assert.equal(ctrl.current, null);
  });

  it("hands off horizontal scrub (>7px) without suppressing click", () => {
    const ctrl = new TactileGestureController<string>();
    ctrl.pointerDown({
      target: "footer-tab",
      pointerId: 1,
      profile: "tactile",
      restingRect: rect,
      clientX: 150,
      clientY: 124,
      dragCancelMode: "horizontal",
    });
    assert.equal(ctrl.pointerMove(1, 150 + HORIZONTAL_DRAG_CANCEL_PX, 124), "none");
    assert.equal(ctrl.pointerMove(1, 150 + HORIZONTAL_DRAG_CANCEL_PX + 1, 124), "spring-out");
    assert.equal(ctrl.current, null);
    // Subsequent pointerUp is ignored (never suppresses FooterNavPanel's own handler)
    assert.equal(ctrl.pointerUp(1, 190, 124).effect, "none");
  });

  it("ignores secondary multi-touch pointers while a primary gesture is active", () => {
    const ctrl = new TactileGestureController<string>();
    assert.equal(
      ctrl.pointerDown({
        target: "btn-a",
        pointerId: 1,
        profile: "tactile",
        restingRect: rect,
        clientX: 150,
        clientY: 124,
      }),
      "press-in",
    );
    assert.equal(
      ctrl.pointerDown({
        target: "btn-b",
        pointerId: 2,
        profile: "tactile",
        restingRect: rect,
        clientX: 150,
        clientY: 124,
      }),
      "none",
    );
    assert.equal(ctrl.current?.target, "btn-a");
  });
});

describe("tactile press codebase invariants", () => {
  it("mounts TactilePressProvider in app/Providers.tsx", () => {
    const src = fs.readFileSync(path.join(ROOT, "apps/web/app/Providers.tsx"), "utf8");
    assert.match(src, /<TactilePressProvider\s*\/>/);
  });

  it("keeps motion.css free of will-change and unlayered button transition overrides", () => {
    const css = fs.readFileSync(path.join(ROOT, "apps/web/app/styles/motion.css"), "utf8");
    assert.doesNotMatch(css, /will-change\s*:/i);
    assert.match(css, /body:not\(\.motion-force-full\)\s*\[data-pressed="true"\]/);
    assert.match(css, /body\.motion-force-reduced\s*\[data-pressed="true"\]/);
  });

  it("removes competing :active scale rules from theme-3077.css and Button.tsx", () => {
    const theme3077 = fs.readFileSync(
      path.join(ROOT, "apps/web/app/styles/themes/theme-3077.css"),
      "utf8",
    );
    assert.doesNotMatch(theme3077, /transform:\s*scale\(0\.98\)\s*!important/);

    const buttonSrc = fs.readFileSync(path.join(ROOT, "apps/web/app/components/Button.tsx"), "utf8");
    assert.doesNotMatch(buttonSrc, /active:scale-\[0\.98\]/);
    assert.match(buttonSrc, /data-press=\{press \?\? defaultPress\}/);
  });
});

describe("release haptic micro-ticks & 50ms unified cooldown", () => {
  function withMockEnv(
    prefs: Record<string, string>,
    fn: (calls: Array<number | number[]>) => void,
  ) {
    const calls: Array<number | number[]> = [];
    const origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const origLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { vibrate: (p: number | number[]) => { calls.push(p); return true; } },
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => prefs[k] ?? null,
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { visibilityState: "visible", cookie: "" },
    });
    resetHapticCooldownForTest();

    try {
      fn(calls);
    } finally {
      resetHapticCooldownForTest();
      if (origNavigator) Object.defineProperty(globalThis, "navigator", origNavigator);
      else delete (globalThis as Record<string, unknown>).navigator;
      if (origLocalStorage) Object.defineProperty(globalThis, "localStorage", origLocalStorage);
      else delete (globalThis as Record<string, unknown>).localStorage;
      if (origDocument) Object.defineProperty(globalThis, "document", origDocument);
      else delete (globalThis as Record<string, unknown>).document;
    }
  }

  it("maps hero -> 10ms, tactile -> 5ms, subtle/none -> 0ms and honors data-haptic overrides", () => {
    assert.equal(resolvePressHapticMs("hero"), 10);
    assert.equal(resolvePressHapticMs("tactile"), 5);
    assert.equal(resolvePressHapticMs("subtle"), 0);
    assert.equal(resolvePressHapticMs("none"), 0);
    assert.equal(resolvePressHapticMs("hero", "off"), 0);
    assert.equal(resolvePressHapticMs("subtle", "tick"), 5);
    assert.equal(resolvePressHapticMs("tactile", "pulse"), 10);
  });

  it("fires only for touch/stylus, stays silent for mouse and drag-out/scroll cancels", () => {
    withMockEnv({ "ludo-haptic": "on", "ludo-press-haptic": "on" }, (calls) => {
      assert.equal(triggerPressHaptic("hero", null, "mouse", { nowMs: 1000 }), false);
      assert.equal(calls.length, 0);

      assert.equal(triggerPressHaptic("hero", null, "touch", { nowMs: 1000 }), true);
      assert.deepEqual(calls, [10]);

      assert.equal(triggerPressHaptic("tactile", null, "pen", { nowMs: 1100 }), true);
      assert.deepEqual(calls, [10, 5]);

      assert.equal(triggerPressHaptic("subtle", null, "touch", { nowMs: 1200 }), false);
      assert.equal(triggerPressHaptic("none", null, "touch", { nowMs: 1300 }), false);
      assert.deepEqual(calls, [10, 5]);
    });
  });

  it("respects ludo-haptic=off and ludo-press-haptic=off, and still fires when ludo-sfx=off", () => {
    withMockEnv({ "ludo-haptic": "off", "ludo-press-haptic": "on" }, (calls) => {
      assert.equal(triggerPressHaptic("hero", null, "touch", { nowMs: 1000 }), false);
      assert.equal(calls.length, 0);
    });

    withMockEnv({ "ludo-haptic": "on", "ludo-press-haptic": "off" }, (calls) => {
      assert.equal(triggerPressHaptic("hero", null, "touch", { nowMs: 1000 }), false);
      assert.equal(calls.length, 0);
    });

    withMockEnv({ "ludo-haptic": "on", "ludo-press-haptic": "on", "ludo-sfx": "off" }, (calls) => {
      assert.equal(triggerPressHaptic("tactile", null, "touch", { nowMs: 1000 }), true);
      assert.deepEqual(calls, [5]);
    });
  });

  it("enforces 50ms unified cooldown against follow-up SoundEngine.play(ui_select)", () => {
    withMockEnv({ "ludo-haptic": "on", "ludo-press-haptic": "on" }, (calls) => {
      const now = Date.now();
      assert.equal(triggerPressHaptic("hero", null, "touch", { nowMs: now }), true);
      assert.deepEqual(calls, [10]);

      // Immediate follow-up inside 50ms window (e.g. click handler -> ui_select) is deduplicated
      const engine = new SoundEngine();
      engine.updatePrefs({ sfx: false, haptics: true });
      engine.play("ui_select");
      assert.deepEqual(calls, [10]);

      // After cooldown window elapses, next haptic fires normally
      assert.equal(fireHaptic(6, { nowMs: now + HAPTIC_COOLDOWN_MS + 1 }), true);
      assert.deepEqual(calls, [10, 6]);
    });
  });
});
