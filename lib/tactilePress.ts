/**
 * Tactile Spring-Press Feedback — pure state machine & configuration.
 *
 * Kept DOM-free so every gesture invariant (resting-rect hit-testing,
 * drag-out/re-entry, scroll cancel, horizontal drag handoff, click suppression)
 * is directly unit-testable in Node.
 */

export type TactilePressProfile = "hero" | "tactile" | "subtle" | "none";

export type DragCancelMode = "none" | "horizontal";

export interface TactileProfileConfig {
  readonly scale: number;
  readonly pressInMs: number;
  readonly springOutMs: number;
  readonly pressInEasing: string;
  readonly springOutEasing: string;
}

export const PRESS_IN_EASING = "cubic-bezier(0.2, 0, 0, 1)";

export const TACTILE_PROFILES: Record<Exclude<TactilePressProfile, "none">, TactileProfileConfig> = {
  hero: {
    scale: 0.94,
    pressInMs: 110,
    springOutMs: 320,
    pressInEasing: PRESS_IN_EASING,
    springOutEasing: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  },
  tactile: {
    scale: 0.95,
    pressInMs: 100,
    springOutMs: 300,
    pressInEasing: PRESS_IN_EASING,
    springOutEasing: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  },
  subtle: {
    scale: 0.97,
    pressInMs: 90,
    springOutMs: 240,
    pressInEasing: PRESS_IN_EASING,
    springOutEasing: "cubic-bezier(0.34, 1.4, 0.64, 1)",
  },
};

/** Resting-rect hit-test expansion in CSS pixels (Touch-Up-Inside tolerance). */
export const EDGE_SLOP_PX = 8;

/** Horizontal scrub threshold inside `[data-press-drag-cancel="horizontal"]` (matches Retro footer). */
export const HORIZONTAL_DRAG_CANCEL_PX = 7;

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function isPointInsideSloppedRect(
  x: number,
  y: number,
  rect: Rect,
  slop: number = EDGE_SLOP_PX,
): boolean {
  return (
    x >= rect.left - slop &&
    x <= rect.right + slop &&
    y >= rect.top - slop &&
    y <= rect.bottom + slop
  );
}

/**
 * Resolve the effective tactile profile for an interactive element.
 *
 * Precedence:
 *  1. Explicit `data-press="none"` always disables.
 *  2. Explicit `data-press="hero" | "tactile" | "subtle"` overrides `data-press-scope="none"`.
 *  3. Ancestor `data-press-scope="none"` disables inherited defaults.
 *  4. Default is `"tactile"`.
 */
export function resolveTactileProfile(
  rawAttr: string | null | undefined,
  inDisabledScope: boolean,
): TactilePressProfile {
  if (rawAttr === "none") return "none";
  if (rawAttr === "hero" || rawAttr === "tactile" || rawAttr === "subtle") {
    return rawAttr;
  }
  if (inDisabledScope) return "none";
  return "tactile";
}

/**
 * Parse a computed CSS `scale` string (`"none"`, `"1"`, `"1.05"`, `"0.95 0.95"`)
 * into a finite positive numeric scalar (falling back to `1`).
 */
export function parseComputedScale(raw: string | null | undefined): number {
  if (!raw || raw === "none") return 1;
  const firstToken = raw.trim().split(/\s+/)[0];
  const parsed = Number.parseFloat(firstToken);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return parsed;
}

export type PressEffect =
  | "none"
  | "press-in"
  | "spring-out"
  | "spring-out-and-suppress-click";

export interface ActiveGesture<T = unknown> {
  readonly target: T;
  readonly pointerId: number;
  readonly profile: Exclude<TactilePressProfile, "none">;
  readonly restingRect: Rect;
  readonly startX: number;
  readonly startY: number;
  readonly dragCancelMode: DragCancelMode;
  isPressed: boolean;
}

/**
 * Stateful gesture tracker for a single active pointer.
 * Returns pure `PressEffect` commands so the DOM provider only executes animations
 * and click suppression without duplicating gesture rules.
 */
export class TactileGestureController<T = unknown> {
  private active: ActiveGesture<T> | null = null;

  get current(): ActiveGesture<T> | null {
    return this.active;
  }

  pointerDown(params: {
    target: T;
    pointerId: number;
    profile: Exclude<TactilePressProfile, "none">;
    restingRect: Rect;
    clientX: number;
    clientY: number;
    dragCancelMode?: DragCancelMode;
  }): PressEffect {
    if (this.active !== null) {
      return "none";
    }
    this.active = {
      target: params.target,
      pointerId: params.pointerId,
      profile: params.profile,
      restingRect: params.restingRect,
      startX: params.clientX,
      startY: params.clientY,
      dragCancelMode: params.dragCancelMode ?? "none",
      isPressed: true,
    };
    return "press-in";
  }

  pointerMove(pointerId: number, clientX: number, clientY: number): PressEffect {
    const g = this.active;
    if (!g || g.pointerId !== pointerId) return "none";

    // Custom horizontal scrubbers (e.g. Retro FooterNavPanel) take over the gesture
    // once horizontal travel exceeds 7px — release visual squish without suppressing pointerup/click.
    if (
      g.dragCancelMode === "horizontal" &&
      Math.abs(clientX - g.startX) > HORIZONTAL_DRAG_CANCEL_PX
    ) {
      const wasPressed = g.isPressed;
      this.active = null;
      return wasPressed ? "spring-out" : "none";
    }

    const inside = isPointInsideSloppedRect(clientX, clientY, g.restingRect);
    if (g.isPressed && !inside) {
      g.isPressed = false;
      return "spring-out";
    }
    if (!g.isPressed && inside) {
      g.isPressed = true;
      return "press-in";
    }
    return "none";
  }

  pointerUp(pointerId: number, clientX: number, clientY: number): {
    effect: PressEffect;
    target: T | null;
    profile: Exclude<TactilePressProfile, "none"> | null;
  } {
    const g = this.active;
    if (!g || g.pointerId !== pointerId) {
      return { effect: "none", target: null, profile: null };
    }
    this.active = null;

    const inside = isPointInsideSloppedRect(clientX, clientY, g.restingRect);
    if (!inside || !g.isPressed) {
      // Released outside the resting rect + slop: guarantee Touch-Up-Inside by suppressing
      // any browser-synthesized click on this target.
      return {
        effect: g.isPressed ? "spring-out-and-suppress-click" : "spring-out-and-suppress-click",
        target: g.target,
        profile: g.profile,
      };
    }

    return {
      effect: "spring-out",
      target: g.target,
      profile: g.profile,
    };
  }

  cancel(reason: "scroll" | "pointercancel" | "blur"): {
    effect: PressEffect;
    target: T | null;
    profile: Exclude<TactilePressProfile, "none"> | null;
  } {
    const g = this.active;
    if (!g) return { effect: "none", target: null, profile: null };
    this.active = null;

    if (reason === "scroll") {
      return {
        effect: "spring-out-and-suppress-click",
        target: g.target,
        profile: g.profile,
      };
    }
    return {
      effect: g.isPressed ? "spring-out" : "none",
      target: g.target,
      profile: g.profile,
    };
  }
}
