// =========================================================================
// Targeted Vitest suite — Lot M1 (Touch Capabilities, Multi-Touch Joystick,
// Mobile Zombie Guardrail & Native Share Helper)
// =========================================================================
import { describe, expect, it, vi } from 'vitest';
import {
  isCoarsePointer,
  isFullscreenSupported,
  isTouchMobileDevice,
  parseTouchOverride,
  type TouchEnv,
} from './touchCapabilities.ts';
import {
  DEFAULT_JOYSTICK_DEADZONE,
  DEFAULT_JOYSTICK_MAX_RADIUS_PX,
  TOUCH_AUTO_SPRINT_THRESHOLD,
  TouchControlState,
  computeJoystickVector,
  shouldTouchAutoSprint,
  type JoystickVector,
} from './touchControls.ts';
import { ModeManager } from '../modes/ModeManager.ts';
import type { GameModeContext, IGameMode } from '../modes/IGameMode.ts';
import {
  isNativeShareAvailable,
  shareNanoBananaExport,
  type ShareNavigatorLike,
} from '../export/nativeShare.ts';

function makeMatchMedia(coarse: boolean, fine: boolean) {
  return (query: string): { matches: boolean } => {
    if (query === '(pointer: coarse)') return { matches: coarse };
    if (query === '(pointer: fine)') return { matches: fine };
    return { matches: false };
  };
}

function makeFakeMode(id: 'visit' | 'zombie', available = true): IGameMode & { entered: number } {
  const mode = {
    id,
    label: id,
    available,
    entered: 0,
    onEnter(): void {
      mode.entered += 1;
    },
    onUpdate(): void {
      // No-op.
    },
    onExit(): void {
      // No-op.
    },
  };
  return mode;
}

describe('touchCapabilities', () => {
  it('detects coarse pointer and Android mobile device', () => {
    const androidEnv: TouchEnv = {
      matchMedia: makeMatchMedia(true, false),
      maxTouchPoints: 5,
      innerWidth: 412,
      innerHeight: 915,
      hasOnTouchStart: true,
    };
    expect(isCoarsePointer(androidEnv)).toBe(true);
    expect(isTouchMobileDevice(androidEnv)).toBe(true);
  });

  it('returns false on desktop mouse and touch-screen laptops with fine pointer', () => {
    const desktopEnv: TouchEnv = {
      matchMedia: makeMatchMedia(false, true),
      maxTouchPoints: 0,
      innerWidth: 1920,
      innerHeight: 1080,
      hasOnTouchStart: false,
    };
    const touchLaptopEnv: TouchEnv = {
      matchMedia: makeMatchMedia(false, true),
      maxTouchPoints: 10,
      innerWidth: 1536,
      innerHeight: 864,
      hasOnTouchStart: true,
    };
    expect(isCoarsePointer(desktopEnv)).toBe(false);
    expect(isTouchMobileDevice(desktopEnv)).toBe(false);
    expect(isTouchMobileDevice(touchLaptopEnv)).toBe(false);
  });

  it('supports explicit and query-string overrides', () => {
    const desktopEnv: TouchEnv = {
      matchMedia: makeMatchMedia(false, true),
      maxTouchPoints: 0,
      search: '?touch=1',
    };
    const mobileEnv: TouchEnv = {
      matchMedia: makeMatchMedia(true, false),
      maxTouchPoints: 5,
      search: '?touch=0',
    };
    expect(parseTouchOverride('?touch=1')).toBe(true);
    expect(parseTouchOverride('?touch=true')).toBe(true);
    expect(parseTouchOverride('?touch=0')).toBe(false);
    expect(parseTouchOverride('?touch=false')).toBe(false);
    expect(parseTouchOverride('?foo=bar')).toBeNull();
    expect(isTouchMobileDevice(desktopEnv)).toBe(true);
    expect(isTouchMobileDevice(mobileEnv)).toBe(false);
    expect(isTouchMobileDevice(desktopEnv, false)).toBe(false);
    expect(isTouchMobileDevice(mobileEnv, true)).toBe(true);
  });

  it('detects fullscreen support safely', () => {
    expect(
      isFullscreenSupported({ fullscreenEnabled: true }, { requestFullscreen: () => Promise.resolve() })
    ).toBe(true);
    expect(
      isFullscreenSupported({ fullscreenEnabled: false }, { requestFullscreen: () => Promise.resolve() })
    ).toBe(false);
    expect(isFullscreenSupported({ fullscreenEnabled: true }, {})).toBe(false);
  });
});

describe('computeJoystickVector & TouchControlState', () => {
  it('applies deadzone and rescales smoothly up to radial clamp <= 1', () => {
    const inside = computeJoystickVector(
      DEFAULT_JOYSTICK_MAX_RADIUS_PX * DEFAULT_JOYSTICK_DEADZONE * 0.8,
      0
    );
    expect(inside.x).toBe(0);
    expect(inside.y).toBe(0);
    expect(inside.magnitude).toBe(0);

    const up = computeJoystickVector(0, -DEFAULT_JOYSTICK_MAX_RADIUS_PX * 2);
    expect(up.x).toBeCloseTo(0, 5);
    expect(up.y).toBeCloseTo(1, 5);
    expect(up.magnitude).toBeCloseTo(1, 5);
    expect(Math.hypot(up.knobOffsetX, up.knobOffsetY)).toBeCloseTo(
      DEFAULT_JOYSTICK_MAX_RADIUS_PX,
      5
    );

    const diag = computeJoystickVector(120, 120);
    expect(Math.hypot(diag.x, diag.y)).toBeLessThanOrEqual(1.000001);
    expect(diag.x).toBeGreaterThan(0);
    expect(diag.y).toBeLessThan(0);
  });

  it('tracks move and look pointerIds independently and resets cleanly on up/cancel', () => {
    const moves: JoystickVector[] = [];
    const looks: Array<[number, number]> = [];
    const state = new TouchControlState({
      onMoveChange: (v) => moves.push(v),
      onLookDelta: (dx, dy) => looks.push([dx, dy]),
    });

    // Pointer 1 starts joystick at center (100, 300)
    expect(state.handleMovePointerDown(1, 100, 300, 100, 300)).toBe(true);
    // Pointer 2 starts camera drag at (500, 200) — must not emit jump delta
    expect(state.handleLookPointerDown(2, 500, 200)).toBe(true);
    expect(looks).toHaveLength(0);
    // Same pointer cannot be claimed by the other zone
    expect(state.handleMovePointerDown(2, 100, 300, 100, 300)).toBe(false);
    expect(state.handleLookPointerDown(1, 400, 200)).toBe(false);

    // Move both independently
    expect(state.handleMovePointerMove(1, 100, 240)).toBe(true);
    expect(state.handleLookPointerMove(2, 530, 185)).toBe(true);
    expect(state.getMoveVector().y).toBeCloseTo(1, 5);
    expect(looks).toEqual([[30, -15]]);

    // Cancel move pointer -> joystick resets while look pointer stays active
    expect(state.handleMovePointerUpOrCancel(1)).toBe(true);
    expect(state.getMoveVector()).toEqual({
      x: 0,
      y: 0,
      magnitude: 0,
      knobOffsetX: 0,
      knobOffsetY: 0,
    });
    expect(state.getActivePointerIds()).toEqual({ move: null, look: 2 });

    // Release look pointer and start a new finger far away -> zero jump delta
    expect(state.handleLookPointerUpOrCancel(2)).toBe(true);
    expect(state.handleLookPointerDown(3, 800, 400)).toBe(true);
    expect(looks).toEqual([[30, -15]]);
    expect(state.handleLookPointerMove(3, 810, 405)).toBe(true);
    expect(looks).toEqual([
      [30, -15],
      [10, 5],
    ]);
  });
});

describe('ModeManager mobile Zombie access & touch auto-sprint', () => {
  it('allows both Visit and Zombie modes in touch mobile mode and on desktop', () => {
    const manager = new ModeManager();
    const visit = makeFakeMode('visit');
    const zombie = makeFakeMode('zombie');
    manager.register(visit);
    manager.register(zombie);

    const ctx = {} as GameModeContext;

    // Mobile touch mode: both Visit and Zombie allowed (Lot M5)
    manager.setTouchMobileMode(true);
    expect(manager.isTouchMobileMode()).toBe(true);
    expect(manager.isModeAllowed('zombie')).toBe(true);
    expect(manager.activate('zombie', ctx)).toBe(true);
    expect(zombie.entered).toBe(1);

    expect(manager.isModeAllowed('visit')).toBe(true);
    expect(manager.activate('visit', ctx)).toBe(true);
    expect(visit.entered).toBe(1);

    // Desktop mode: still allowed
    manager.setTouchMobileMode(false);
    expect(manager.isTouchMobileMode()).toBe(false);
    expect(manager.isModeAllowed('zombie')).toBe(true);
    expect(manager.activate('zombie', ctx)).toBe(true);
    expect(zombie.entered).toBe(2);
  });

  it('activates touch auto-sprint strictly above TOUCH_AUTO_SPRINT_THRESHOLD (0.85)', () => {
    expect(TOUCH_AUTO_SPRINT_THRESHOLD).toBe(0.85);
    expect(shouldTouchAutoSprint(0)).toBe(false);
    expect(shouldTouchAutoSprint(0.5)).toBe(false);
    expect(shouldTouchAutoSprint(0.85)).toBe(false);
    expect(shouldTouchAutoSprint(0.86)).toBe(true);
    expect(shouldTouchAutoSprint(1)).toBe(true);
    expect(shouldTouchAutoSprint(Number.NaN)).toBe(false);
  });
});

describe('nativeShare', () => {
  it('shares PNG file + prompt when navigator.share and canShare({ files }) succeed', async () => {
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);
    const nav: ShareNavigatorLike = { share, canShare };
    const onFallback = vi.fn();

    expect(isNativeShareAvailable(nav)).toBe(true);
    const status = await shareNanoBananaExport({
      pngBlob: new Blob(['png-bytes'], { type: 'image/png' }),
      filename: 'maison3d.png',
      promptText: 'Prompt archi',
      nav,
      onFallback,
    });

    expect(status).toBe('shared_with_file');
    expect(canShare).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('returns aborted silently without fallback on AbortError', async () => {
    const abortErr = Object.assign(new Error('User cancelled'), { name: 'AbortError' });
    const nav: ShareNavigatorLike = {
      share: vi.fn(async () => {
        throw abortErr;
      }),
      canShare: () => false,
    };
    const onFallback = vi.fn();

    const status = await shareNanoBananaExport({
      pngBlob: new Blob(['png-bytes'], { type: 'image/png' }),
      filename: 'maison3d.png',
      promptText: 'Prompt archi',
      nav,
      onFallback,
    });

    expect(status).toBe('aborted');
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('runs fallback when Web Share API is unavailable or throws non-abort error', async () => {
    const fallback1 = vi.fn();
    expect(isNativeShareAvailable({})).toBe(false);
    const unavailableStatus = await shareNanoBananaExport({
      pngBlob: null,
      filename: 'maison3d.png',
      promptText: 'Prompt archi',
      nav: {},
      onFallback: fallback1,
    });
    expect(unavailableStatus).toBe('fallback');
    expect(fallback1).toHaveBeenCalledTimes(1);

    const fallback2 = vi.fn();
    const errorStatus = await shareNanoBananaExport({
      pngBlob: null,
      filename: 'maison3d.png',
      promptText: 'Prompt archi',
      nav: {
        share: vi.fn(async () => {
          throw new Error('Share failed');
        }),
      },
      onFallback: fallback2,
    });
    expect(errorStatus).toBe('fallback');
    expect(fallback2).toHaveBeenCalledTimes(1);
  });
});
