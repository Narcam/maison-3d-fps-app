// =========================================================================
// touchCapabilities — Pure detection helpers for touch/mobile devices
// Node-testable via dependency injection (no jsdom required).
// =========================================================================

export interface TouchEnv {
  matchMedia?: (query: string) => { matches: boolean };
  maxTouchPoints?: number;
  innerWidth?: number;
  innerHeight?: number;
  search?: string;
  hasOnTouchStart?: boolean;
}

const MOBILE_MAX_SHORT_SIDE_PX = 1024;

export function getDefaultTouchEnv(): TouchEnv {
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  return {
    matchMedia:
      hasWindow && typeof window.matchMedia === 'function'
        ? (query: string) => window.matchMedia(query)
        : undefined,
    maxTouchPoints: hasNavigator ? navigator.maxTouchPoints : 0,
    innerWidth: hasWindow ? window.innerWidth : undefined,
    innerHeight: hasWindow ? window.innerHeight : undefined,
    search: hasWindow ? window.location.search : '',
    hasOnTouchStart: hasWindow ? 'ontouchstart' in window : false,
  };
}

export function parseTouchOverride(search?: string): boolean | null {
  if (!search) {
    return null;
  }
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('touch');
    if (raw === null) {
      return null;
    }
    const normalized = raw.trim().toLowerCase();
    if (normalized === '1' || normalized === 'true') {
      return true;
    }
    if (normalized === '0' || normalized === 'false') {
      return false;
    }
    return null;
  } catch {
    return null;
  }
}

export function isCoarsePointer(env: TouchEnv = getDefaultTouchEnv()): boolean {
  return env.matchMedia?.('(pointer: coarse)').matches === true;
}

export function isTouchMobileDevice(
  env: TouchEnv = getDefaultTouchEnv(),
  override?: boolean | null
): boolean {
  if (override === true) {
    return true;
  }
  if (override === false) {
    return false;
  }

  const queryOverride = parseTouchOverride(env.search);
  if (queryOverride !== null) {
    return queryOverride;
  }

  const coarse = isCoarsePointer(env);
  const fine = env.matchMedia?.('(pointer: fine)').matches === true;
  const hasTouch = (env.maxTouchPoints ?? 0) > 0 || env.hasOnTouchStart === true;

  if (coarse && hasTouch) {
    return true;
  }
  if (coarse && !fine) {
    return true;
  }
  if (hasTouch && !fine) {
    if (typeof env.innerWidth === 'number' && typeof env.innerHeight === 'number') {
      return Math.min(env.innerWidth, env.innerHeight) <= MOBILE_MAX_SHORT_SIDE_PX;
    }
    return true;
  }
  return false;
}

export interface FullscreenDocLike {
  fullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  exitFullscreen?: unknown;
}

export interface FullscreenElementLike {
  requestFullscreen?: unknown;
}

export function isFullscreenSupported(
  doc?: FullscreenDocLike,
  el?: FullscreenElementLike
): boolean {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  const targetEl = el ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  if (!targetDoc || !targetEl) {
    return false;
  }
  return targetDoc.fullscreenEnabled !== false && typeof targetEl.requestFullscreen === 'function';
}
