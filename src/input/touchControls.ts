// =========================================================================
// touchControls — Dual-pointer virtual joystick & camera drag controller
// Pure state machine (TouchControlState) separated from DOM adapter.
// =========================================================================

export const DEFAULT_JOYSTICK_DEADZONE = 0.12;
export const DEFAULT_JOYSTICK_MAX_RADIUS_PX = 52;
export const TOUCH_AUTO_SPRINT_THRESHOLD = 0.85;

export function shouldTouchAutoSprint(
  magnitude: number,
  threshold: number = TOUCH_AUTO_SPRINT_THRESHOLD
): boolean {
  return Number.isFinite(magnitude) && magnitude > threshold;
}

export interface JoystickVector {
  /** Horizontal axis in [-1, 1] (right positive). */
  x: number;
  /** Vertical movement axis in [-1, 1] (forward/up positive). */
  y: number;
  /** Normalized radial magnitude in [0, 1]. */
  magnitude: number;
  /** Clamped visual offset X in pixels for the joystick knob. */
  knobOffsetX: number;
  /** Clamped visual offset Y in pixels for the joystick knob. */
  knobOffsetY: number;
}

const ZERO_JOYSTICK: JoystickVector = {
  x: 0,
  y: 0,
  magnitude: 0,
  knobOffsetX: 0,
  knobOffsetY: 0,
};

export function computeJoystickVector(
  dx: number,
  dy: number,
  maxRadiusPx: number = DEFAULT_JOYSTICK_MAX_RADIUS_PX,
  deadzone: number = DEFAULT_JOYSTICK_DEADZONE
): JoystickVector {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || maxRadiusPx <= 0) {
    return { ...ZERO_JOYSTICK };
  }
  const dist = Math.hypot(dx, dy);
  if (dist === 0) {
    return { ...ZERO_JOYSTICK };
  }

  const clampedDist = Math.min(dist, maxRadiusPx);
  const dirX = dx / dist;
  const dirY = dy / dist;
  const knobOffsetX = dirX * clampedDist;
  const knobOffsetY = dirY * clampedDist;

  const safeDeadzone = Math.min(Math.max(deadzone, 0), 0.95);
  const rawNorm = Math.min(1, dist / maxRadiusPx);
  if (rawNorm <= safeDeadzone) {
    return {
      x: 0,
      y: 0,
      magnitude: 0,
      knobOffsetX,
      knobOffsetY,
    };
  }

  const scaledMag = Math.min(1, (rawNorm - safeDeadzone) / (1 - safeDeadzone));
  return {
    x: dirX * scaledMag,
    y: -dirY * scaledMag,
    magnitude: scaledMag,
    knobOffsetX,
    knobOffsetY,
  };
}

export interface TouchControlStateOptions {
  maxRadiusPx?: number;
  deadzone?: number;
  onMoveChange?: (vector: JoystickVector) => void;
  onLookDelta?: (deltaX: number, deltaY: number) => void;
}

export class TouchControlState {
  private readonly maxRadiusPx: number;
  private readonly deadzone: number;
  private readonly onMoveChange?: (vector: JoystickVector) => void;
  private readonly onLookDelta?: (deltaX: number, deltaY: number) => void;

  private movePointerId: number | null = null;
  private moveOriginX = 0;
  private moveOriginY = 0;
  private moveVector: JoystickVector = { ...ZERO_JOYSTICK };

  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  constructor(options: TouchControlStateOptions = {}) {
    this.maxRadiusPx = options.maxRadiusPx ?? DEFAULT_JOYSTICK_MAX_RADIUS_PX;
    this.deadzone = options.deadzone ?? DEFAULT_JOYSTICK_DEADZONE;
    this.onMoveChange = options.onMoveChange;
    this.onLookDelta = options.onLookDelta;
  }

  public handleMovePointerDown(
    pointerId: number,
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number
  ): boolean {
    if (this.movePointerId !== null || pointerId === this.lookPointerId) {
      return false;
    }
    this.movePointerId = pointerId;
    this.moveOriginX = centerX;
    this.moveOriginY = centerY;
    this.moveVector = computeJoystickVector(
      clientX - this.moveOriginX,
      clientY - this.moveOriginY,
      this.maxRadiusPx,
      this.deadzone
    );
    this.onMoveChange?.(this.moveVector);
    return true;
  }

  public handleMovePointerMove(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.movePointerId !== pointerId) {
      return false;
    }
    this.moveVector = computeJoystickVector(
      clientX - this.moveOriginX,
      clientY - this.moveOriginY,
      this.maxRadiusPx,
      this.deadzone
    );
    this.onMoveChange?.(this.moveVector);
    return true;
  }

  public handleMovePointerUpOrCancel(pointerId: number): boolean {
    if (this.movePointerId !== pointerId) {
      return false;
    }
    this.movePointerId = null;
    this.moveVector = { ...ZERO_JOYSTICK };
    this.onMoveChange?.(this.moveVector);
    return true;
  }

  public handleLookPointerDown(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.lookPointerId !== null || pointerId === this.movePointerId) {
      return false;
    }
    this.lookPointerId = pointerId;
    this.lookLastX = clientX;
    this.lookLastY = clientY;
    return true;
  }

  public handleLookPointerMove(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.lookPointerId !== pointerId) {
      return false;
    }
    const deltaX = clientX - this.lookLastX;
    const deltaY = clientY - this.lookLastY;
    this.lookLastX = clientX;
    this.lookLastY = clientY;
    if (deltaX !== 0 || deltaY !== 0) {
      this.onLookDelta?.(deltaX, deltaY);
    }
    return true;
  }

  public handleLookPointerUpOrCancel(pointerId: number): boolean {
    if (this.lookPointerId !== pointerId) {
      return false;
    }
    this.lookPointerId = null;
    return true;
  }

  public reset(): void {
    this.movePointerId = null;
    this.lookPointerId = null;
    this.moveVector = { ...ZERO_JOYSTICK };
    this.onMoveChange?.(this.moveVector);
  }

  public getMoveVector(): JoystickVector {
    return { ...this.moveVector };
  }

  public getActivePointerIds(): { move: number | null; look: number | null } {
    return {
      move: this.movePointerId,
      look: this.lookPointerId,
    };
  }
}

export interface TouchControlsOptions {
  joystickZone: HTMLElement;
  joystickBase: HTMLElement;
  joystickKnob: HTMLElement;
  lookZone: HTMLElement;
  maxRadiusPx?: number;
  deadzone?: number;
  onMoveChange: (vector: JoystickVector) => void;
  onLookDelta: (deltaX: number, deltaY: number) => void;
}

function safeSetPointerCapture(el: HTMLElement, pointerId: number): void {
  if (typeof el.setPointerCapture !== 'function') {
    return;
  }
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Ignore capture errors on synthetic or already-ended pointers.
  }
}

export class TouchControls {
  private readonly joystickBase: HTMLElement;
  private readonly joystickKnob: HTMLElement;
  private readonly lookZone: HTMLElement;
  private readonly state: TouchControlState;
  private enabled = false;

  private readonly updateKnobVisual = (vec: JoystickVector): void => {
    this.joystickKnob.style.transform = `translate3d(${vec.knobOffsetX.toFixed(1)}px, ${vec.knobOffsetY.toFixed(1)}px, 0)`;
    const active = this.state.getActivePointerIds().move !== null;
    this.joystickBase.classList.toggle('is-active', active);
  };

  private readonly handleMoveDown = (ev: PointerEvent): void => {
    if (!this.enabled) return;
    ev.preventDefault();
    const rect = this.joystickBase.getBoundingClientRect();
    const centerX = rect.left + rect.width * 0.5;
    const centerY = rect.top + rect.height * 0.5;
    if (this.state.handleMovePointerDown(ev.pointerId, ev.clientX, ev.clientY, centerX, centerY)) {
      safeSetPointerCapture(this.joystickBase, ev.pointerId);
      this.joystickBase.classList.add('is-active');
    }
  };

  private readonly handleMoveMove = (ev: PointerEvent): void => {
    if (!this.enabled) return;
    if (this.state.handleMovePointerMove(ev.pointerId, ev.clientX, ev.clientY)) {
      ev.preventDefault();
    }
  };

  private readonly handleMoveEnd = (ev: PointerEvent): void => {
    if (this.state.handleMovePointerUpOrCancel(ev.pointerId)) {
      ev.preventDefault();
      this.joystickBase.classList.remove('is-active');
    }
  };

  private readonly handleLookDown = (ev: PointerEvent): void => {
    if (!this.enabled) return;
    ev.preventDefault();
    if (this.state.handleLookPointerDown(ev.pointerId, ev.clientX, ev.clientY)) {
      safeSetPointerCapture(this.lookZone, ev.pointerId);
    }
  };

  private readonly handleLookMove = (ev: PointerEvent): void => {
    if (!this.enabled) return;
    if (this.state.handleLookPointerMove(ev.pointerId, ev.clientX, ev.clientY)) {
      ev.preventDefault();
    }
  };

  private readonly handleLookEnd = (ev: PointerEvent): void => {
    if (this.state.handleLookPointerUpOrCancel(ev.pointerId)) {
      ev.preventDefault();
    }
  };

  private readonly handleResetAll = (): void => {
    this.state.reset();
    this.joystickBase.classList.remove('is-active');
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.handleResetAll();
    }
  };

  constructor(options: TouchControlsOptions) {
    this.joystickBase = options.joystickBase;
    this.joystickKnob = options.joystickKnob;
    this.lookZone = options.lookZone;

    this.state = new TouchControlState({
      maxRadiusPx: options.maxRadiusPx,
      deadzone: options.deadzone,
      onMoveChange: (vector) => {
        this.updateKnobVisual(vector);
        options.onMoveChange(vector);
      },
      onLookDelta: options.onLookDelta,
    });

    this.joystickBase.addEventListener('pointerdown', this.handleMoveDown);
    this.joystickBase.addEventListener('pointermove', this.handleMoveMove);
    this.joystickBase.addEventListener('pointerup', this.handleMoveEnd);
    this.joystickBase.addEventListener('pointercancel', this.handleMoveEnd);
    this.joystickBase.addEventListener('lostpointercapture', this.handleMoveEnd);

    this.lookZone.addEventListener('pointerdown', this.handleLookDown);
    this.lookZone.addEventListener('pointermove', this.handleLookMove);
    this.lookZone.addEventListener('pointerup', this.handleLookEnd);
    this.lookZone.addEventListener('pointercancel', this.handleLookEnd);
    this.lookZone.addEventListener('lostpointercapture', this.handleLookEnd);

    window.addEventListener('blur', this.handleResetAll);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.handleResetAll();
    }
  }

  public dispose(): void {
    this.joystickBase.removeEventListener('pointerdown', this.handleMoveDown);
    this.joystickBase.removeEventListener('pointermove', this.handleMoveMove);
    this.joystickBase.removeEventListener('pointerup', this.handleMoveEnd);
    this.joystickBase.removeEventListener('pointercancel', this.handleMoveEnd);
    this.joystickBase.removeEventListener('lostpointercapture', this.handleMoveEnd);

    this.lookZone.removeEventListener('pointerdown', this.handleLookDown);
    this.lookZone.removeEventListener('pointermove', this.handleLookMove);
    this.lookZone.removeEventListener('pointerup', this.handleLookEnd);
    this.lookZone.removeEventListener('pointercancel', this.handleLookEnd);
    this.lookZone.removeEventListener('lostpointercapture', this.handleLookEnd);

    window.removeEventListener('blur', this.handleResetAll);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.handleResetAll();
  }
}
