"use client";

import { useEffect } from "react";
import { prefersReducedMotion } from "@3077/client/motion";
import { triggerPressHaptic } from "@3077/client/haptics";
import {
  DragCancelMode,
  TACTILE_PROFILES,
  TactileGestureController,
  TactilePressProfile,
  parseComputedScale,
  resolveTactileProfile,
} from "@3077/engine/tactilePress";

const INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="tab"], [role="radio"], [data-press]:not([data-press="none"])';

const EXCLUDED_PORTAL_SELECTOR =
  'w3m-modal, appkit-modal, [data-testid="w3m-modal"]';

function findInteractiveTarget(rawTarget: EventTarget | null): {
  el: HTMLElement;
  profile: Exclude<TactilePressProfile, "none">;
  dragCancelMode: DragCancelMode;
} | null {
  if (!(rawTarget instanceof Element)) return null;
  if (rawTarget.closest(EXCLUDED_PORTAL_SELECTOR)) return null;

  const candidate = rawTarget.closest(INTERACTIVE_SELECTOR);
  if (!(candidate instanceof HTMLElement)) return null;

  if (
    candidate.hasAttribute("disabled") ||
    candidate.getAttribute("aria-disabled") === "true" ||
    candidate.getAttribute("aria-busy") === "true"
  ) {
    return null;
  }

  const rawAttr = candidate.getAttribute("data-press");
  const inDisabledScope = Boolean(candidate.closest('[data-press-scope="none"]'));
  const profile = resolveTactileProfile(rawAttr, inDisabledScope);
  if (profile === "none") return null;

  const dragCancelEl = candidate.closest("[data-press-drag-cancel]");
  const dragCancelMode: DragCancelMode =
    dragCancelEl?.getAttribute("data-press-drag-cancel") === "horizontal"
      ? "horizontal"
      : "none";

  return { el: candidate, profile, dragCancelMode };
}

function readLiveScale(el: HTMLElement): number {
  return parseComputedScale(window.getComputedStyle(el).scale);
}

/**
 * Root capture-phase tactile spring-press controller.
 *
 * - Zero React state / zero re-renders.
 * - Animates standalone CSS `scale` via Web Animations API so Tailwind v4
 *   `transition-*` utilities, `transform`, and `hover:scale-*` remain intact.
 * - Snapshots unscaled resting rect once at `pointerdown` for true Touch-Up-Inside.
 * - Leaves zero animations in `document.getAnimations()` once spring-back finishes.
 */
export function TactilePressProvider() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const controller = new TactileGestureController<HTMLElement>();
    const activeAnimations = new WeakMap<HTMLElement, Animation>();
    let keyboardTarget: {
      el: HTMLElement;
      profile: Exclude<TactilePressProfile, "none">;
    } | null = null;
    let suppressedClickTarget: HTMLElement | null = null;
    let suppressClearRaf: number | null = null;

    const clearSuppressedClick = () => {
      suppressedClickTarget = null;
      if (suppressClearRaf !== null) {
        window.cancelAnimationFrame(suppressClearRaf);
        suppressClearRaf = null;
      }
    };

    const armClickSuppression = (el: HTMLElement) => {
      clearSuppressedClick();
      suppressedClickTarget = el;
      suppressClearRaf = window.requestAnimationFrame(() => {
        suppressedClickTarget = null;
        suppressClearRaf = null;
      });
    };

    const animatePressIn = (
      el: HTMLElement,
      profile: Exclude<TactilePressProfile, "none">,
    ) => {
      el.setAttribute("data-pressed", "true");
      if (prefersReducedMotion() || typeof el.animate !== "function") return;

      const cfg = TACTILE_PROFILES[profile];
      const existing = activeAnimations.get(el);
      const startScale = readLiveScale(el);
      if (existing) {
        existing.cancel();
        activeAnimations.delete(el);
      }

      // Compute resting CSS scale (preserves hover:scale-* if active) so squish is relative.
      const restScale = readLiveScale(el);
      const targetScale = Number((restScale * cfg.scale).toFixed(4));

      const anim = el.animate(
        [{ scale: String(startScale) }, { scale: String(targetScale) }],
        {
          duration: cfg.pressInMs,
          easing: cfg.pressInEasing,
          fill: "forwards",
        },
      );
      activeAnimations.set(el, anim);
    };

    const animateSpringOut = (
      el: HTMLElement,
      profile: Exclude<TactilePressProfile, "none">,
    ) => {
      el.removeAttribute("data-pressed");
      const existing = activeAnimations.get(el);

      if (prefersReducedMotion() || typeof el.animate !== "function") {
        if (existing) {
          existing.cancel();
          activeAnimations.delete(el);
        }
        return;
      }

      // Capture mid-flight scale before canceling the hold animation.
      const startScale = readLiveScale(el);
      if (existing) {
        existing.cancel();
        activeAnimations.delete(el);
      }

      const restScale = readLiveScale(el);
      if (Math.abs(startScale - restScale) < 0.001) return;

      const cfg = TACTILE_PROFILES[profile];
      const anim = el.animate(
        [{ scale: String(startScale) }, { scale: String(restScale) }],
        {
          duration: cfg.springOutMs,
          easing: cfg.springOutEasing,
          fill: "none",
        },
      );
      activeAnimations.set(el, anim);

      const cleanup = () => {
        if (activeAnimations.get(el) === anim) {
          activeAnimations.delete(el);
        }
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!e.isPrimary) return;

      const resolved = findInteractiveTarget(e.target);
      if (!resolved) return;

      const { el, profile, dragCancelMode } = resolved;
      // Snapshot resting rect BEFORE starting the squish animation.
      const rect = el.getBoundingClientRect();
      const effect = controller.pointerDown({
        target: el,
        pointerId: e.pointerId,
        profile,
        restingRect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        },
        clientX: e.clientX,
        clientY: e.clientY,
        dragCancelMode,
      });

      if (effect === "press-in") {
        animatePressIn(el, profile);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const active = controller.current;
      if (!active || active.pointerId !== e.pointerId) return;

      const { target, profile } = active;
      const effect = controller.pointerMove(e.pointerId, e.clientX, e.clientY);
      if (effect === "spring-out") {
        animateSpringOut(target, profile);
      } else if (effect === "press-in") {
        animatePressIn(target, profile);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const result = controller.pointerUp(e.pointerId, e.clientX, e.clientY);
      if (!result.target || !result.profile) return;

      if (result.effect === "spring-out") {
        triggerPressHaptic(result.profile, result.target, e.pointerType);
        animateSpringOut(result.target, result.profile);
      } else if (result.effect === "spring-out-and-suppress-click") {
        animateSpringOut(result.target, result.profile);
        armClickSuppression(result.target);
      }
    };

    const onPointerCancel = () => {
      const result = controller.cancel("pointercancel");
      if (result.target && result.profile && result.effect === "spring-out") {
        animateSpringOut(result.target, result.profile);
      }
    };

    const onScroll = () => {
      const result = controller.cancel("scroll");
      if (result.target && result.profile) {
        animateSpringOut(result.target, result.profile);
        if (result.effect === "spring-out-and-suppress-click") {
          armClickSuppression(result.target);
        }
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!suppressedClickTarget) return;
      const target = e.target;
      if (
        target instanceof Node &&
        (target === suppressedClickTarget || suppressedClickTarget.contains(target))
      ) {
        e.preventDefault();
        e.stopPropagation();
        clearSuppressedClick();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      if (keyboardTarget) return;

      const resolved = findInteractiveTarget(e.target);
      if (!resolved) return;

      keyboardTarget = { el: resolved.el, profile: resolved.profile };
      animatePressIn(resolved.el, resolved.profile);
    };

    const releaseKeyboard = () => {
      if (!keyboardTarget) return;
      const { el, profile } = keyboardTarget;
      keyboardTarget = null;
      animateSpringOut(el, profile);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      releaseKeyboard();
    };

    const onWindowBlur = () => {
      const result = controller.cancel("blur");
      if (result.target && result.profile && result.effect === "spring-out") {
        animateSpringOut(result.target, result.profile);
      }
      releaseKeyboard();
      clearSuppressedClick();
    };

    const capturePassive: AddEventListenerOptions = { capture: true, passive: true };
    const captureOnly: AddEventListenerOptions = { capture: true };

    window.addEventListener("pointerdown", onPointerDown, capturePassive);
    window.addEventListener("pointermove", onPointerMove, capturePassive);
    window.addEventListener("pointerup", onPointerUp, capturePassive);
    window.addEventListener("pointercancel", onPointerCancel, capturePassive);
    window.addEventListener("scroll", onScroll, capturePassive);
    window.addEventListener("click", onClickCapture, captureOnly);
    window.addEventListener("keydown", onKeyDown, capturePassive);
    window.addEventListener("keyup", onKeyUp, capturePassive);
    window.addEventListener("blur", onWindowBlur);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, capturePassive);
      window.removeEventListener("pointermove", onPointerMove, capturePassive);
      window.removeEventListener("pointerup", onPointerUp, capturePassive);
      window.removeEventListener("pointercancel", onPointerCancel, capturePassive);
      window.removeEventListener("scroll", onScroll, capturePassive);
      window.removeEventListener("click", onClickCapture, captureOnly);
      window.removeEventListener("keydown", onKeyDown, capturePassive);
      window.removeEventListener("keyup", onKeyUp, capturePassive);
      window.removeEventListener("blur", onWindowBlur);
      clearSuppressedClick();
    };
  }, []);

  return null;
}
