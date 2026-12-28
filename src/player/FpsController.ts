// =========================================================================
// FpsController — Pointer Lock + KeyboardEvent.code (AZERTY ZQSD & arrows)
// Uses Rapier3D KinematicCharacterController for collisions, stairs & gravity
// Triggers action key (E), primary click and footstep callbacks.
// =========================================================================
import * as THREE from 'three';
import {
  GRAVITY_MPS2,
  PLAYER_EYE_HEIGHT,
  type PhysicsWorld,
} from '../physics/PhysicsWorld.ts';
import { computeTouchLookRadians, shouldTouchAutoSprint } from '../input/touchControls.ts';

const MAX_DELTA_S = 0.05;
const MAX_PITCH_RAD = THREE.MathUtils.degToRad(82);
const BASE_MOUSE_RAD_PER_PX = 0.0022;
const WALK_SPEED_MPS = 3.4;
const SPRINT_SPEED_MPS = 5.6;
const JUMP_VELOCITY_MPS = 6.2;
const WHEEL_COOLDOWN_MS = 65;

export interface FpsControllerCallbacks {
  onLockChange?: (locked: boolean) => void;
  onActionKey?: () => void;
  onPrimaryClick?: () => void;
  onPrimaryRelease?: () => void;
  onWeaponSlot?: (slot: number) => void;
  onWeaponCycle?: (delta: number) => void;
  onFlashlightToggle?: () => void;
  onLightingCycle?: () => void;
  onExportCapture?: () => void;
  onFootstep?: (sprinting: boolean) => void;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export class FpsController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly callbacks: FpsControllerCallbacks;

  private readonly keysDown = new Set<string>();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly moveDir = new THREE.Vector3();

  private yaw = 0;
  private pitch = 0;
  private verticalVelocity = 0;
  private grounded = true;
  private bobTimer = 0;
  private lastStepCycle = -1;
  private sensitivity = 1.0;
  private active = false;
  private pointerLocked = false;
  private touchMode = false;
  private touchMoveRight = 0;
  private touchMoveForward = 0;
  private touchJumpQueued = false;
  private moving = false;
  private sprinting = false;
  private lastWheelTimeMs = 0;

  private readonly handleKeyDown = (ev: KeyboardEvent): void => {
    if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'ArrowDown' || ev.code === 'ArrowLeft' || ev.code === 'ArrowRight') {
      if (this.active) ev.preventDefault();
    }
    this.keysDown.add(ev.code);
    if (ev.code === 'KeyE' && this.active && this.pointerLocked && !ev.repeat) {
      this.callbacks.onActionKey?.();
    }
    if (ev.code === 'KeyF' && this.active && this.pointerLocked && !ev.repeat) {
      this.callbacks.onFlashlightToggle?.();
    }
    if (
      ev.code === 'KeyL' &&
      this.active &&
      this.pointerLocked &&
      !ev.repeat &&
      !isEditableEventTarget(ev.target)
    ) {
      this.callbacks.onLightingCycle?.();
    }
    if (
      ev.code === 'KeyP' &&
      this.active &&
      this.pointerLocked &&
      !ev.repeat &&
      !isEditableEventTarget(ev.target)
    ) {
      this.callbacks.onExportCapture?.();
    }
    if (this.active && this.pointerLocked && !ev.repeat) {
      if (ev.code === 'Digit1') this.callbacks.onWeaponSlot?.(1);
      else if (ev.code === 'Digit2') this.callbacks.onWeaponSlot?.(2);
      else if (ev.code === 'Digit3') this.callbacks.onWeaponSlot?.(3);
      else if (ev.code === 'Digit4') this.callbacks.onWeaponSlot?.(4);
    }
  };

  private readonly handleKeyUp = (ev: KeyboardEvent): void => {
    this.keysDown.delete(ev.code);
  };

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
    this.callbacks.onPrimaryRelease?.();
  };

  private readonly handleMouseDown = (ev: MouseEvent): void => {
    if (ev.button === 0 && this.active && this.pointerLocked) {
      this.callbacks.onPrimaryClick?.();
    }
  };

  private readonly handleMouseUp = (ev: MouseEvent): void => {
    if (ev.button === 0) {
      this.callbacks.onPrimaryRelease?.();
    }
  };

  private readonly handleWheel = (ev: WheelEvent): void => {
    if (!this.active || !this.pointerLocked) return;
    const rawDelta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
    if (Math.abs(rawDelta) < 0.01) return;
    ev.preventDefault();
    const now = performance.now();
    if (now - this.lastWheelTimeMs < WHEEL_COOLDOWN_MS) return;
    this.lastWheelTimeMs = now;
    this.callbacks.onWeaponCycle?.(rawDelta > 0 ? 1 : -1);
  };

  private readonly handleMouseMove = (ev: MouseEvent): void => {
    if (!this.active || !this.pointerLocked) return;
    const scale = BASE_MOUSE_RAD_PER_PX * this.sensitivity;
    this.yaw -= ev.movementX * scale;
    this.pitch = THREE.MathUtils.clamp(this.pitch - ev.movementY * scale, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    this.applyCameraRotation();
  };

  private readonly handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.domElement;
    if (!this.pointerLocked) {
      this.keysDown.clear();
      this.moving = false;
      this.sprinting = false;
      this.callbacks.onPrimaryRelease?.();
    }
    this.callbacks.onLockChange?.(this.pointerLocked);
  };

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    callbacks: FpsControllerCallbacks = {}
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.callbacks = callbacks;

    this.camera.rotation.order = 'YXZ';
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('mousedown', this.handleMouseDown);
    document.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  public setSensitivity(value: number): void {
    this.sensitivity = THREE.MathUtils.clamp(value, 0.1, 4.0);
  }

  public setTouchMode(enabled: boolean): void {
    this.touchMode = enabled;
    if (!enabled) {
      this.touchMoveRight = 0;
      this.touchMoveForward = 0;
    }
  }

  public isControlReady(): boolean {
    return this.active && (this.touchMode || this.pointerLocked);
  }

  public setTouchMoveInput(right: number, forward: number): void {
    const mag = Math.hypot(right, forward);
    if (!Number.isFinite(mag) || mag === 0) {
      this.touchMoveRight = 0;
      this.touchMoveForward = 0;
      return;
    }
    const scale = mag > 1 ? 1 / mag : 1;
    this.touchMoveRight = right * scale;
    this.touchMoveForward = forward * scale;
  }

  public applyTouchLookDelta(deltaX: number, deltaY: number): void {
    if (!this.active || !this.touchMode) {
      return;
    }
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }
    const viewportWidth =
      this.domElement.clientWidth > 0
        ? this.domElement.clientWidth
        : typeof window !== 'undefined' && window.innerWidth > 0
          ? window.innerWidth
          : 390;
    const { yawDelta, pitchDelta } = computeTouchLookRadians(
      deltaX,
      deltaY,
      viewportWidth,
      this.sensitivity
    );
    this.yaw += yawDelta;
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchDelta, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    this.applyCameraRotation();
  }

  public triggerJump(): void {
    if (!this.active) {
      return;
    }
    this.touchJumpQueued = true;
  }

  public setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.keysDown.clear();
      this.touchMoveRight = 0;
      this.touchMoveForward = 0;
      this.touchJumpQueued = false;
      this.verticalVelocity = 0;
      this.moving = false;
      this.sprinting = false;
      this.callbacks.onPrimaryRelease?.();
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public getMovementState(): { isMoving: boolean; isSprinting: boolean } {
    return { isMoving: this.moving, isSprinting: this.sprinting };
  }

  public requestPointerLock(): void {
    if (this.touchMode) {
      return;
    }
    if (document.pointerLockElement !== this.domElement) {
      const result = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Browser may reject lock if user pressed Escape very quickly.
        });
      }
    }
  }

  public exitPointerLock(): void {
    if (this.touchMode) {
      return;
    }
    if (document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
    }
  }

  public resetPose(x: number, y: number, z: number, yawRad: number): void {
    this.yaw = yawRad;
    this.pitch = 0;
    this.verticalVelocity = 0;
    this.touchJumpQueued = false;
    this.grounded = true;
    this.bobTimer = 0;
    this.lastStepCycle = -1;
    this.camera.position.set(x, y + PLAYER_EYE_HEIGHT, z);
    this.applyCameraRotation();
  }

  private applyCameraRotation(): void {
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  public update(rawDt: number, physics: PhysicsWorld): void {
    const dt = Math.min(Math.max(rawDt, 0), MAX_DELTA_S);
    if (!this.active || (!this.pointerLocked && !this.touchMode) || dt === 0) {
      return;
    }

    const forwardInput =
      (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') ? 1 : 0) -
      (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') ? 1 : 0);
    const rightInput =
      (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight') ? 1 : 0) -
      (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft') ? 1 : 0);

    this.forwardVec.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.rightVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.moveDir.set(0, 0, 0);
    this.moveDir.addScaledVector(this.forwardVec, forwardInput);
    this.moveDir.addScaledVector(this.rightVec, rightInput);

    let isMoving = this.moveDir.lengthSq() > 0;
    let touchAutoSprinting = false;
    if (isMoving) {
      this.moveDir.normalize();
    } else if (this.touchMode) {
      const touchMag = Math.hypot(this.touchMoveRight, this.touchMoveForward);
      if (touchMag > 0) {
        const clampedMag = Math.min(1, touchMag);
        this.moveDir.addScaledVector(this.forwardVec, (this.touchMoveForward / touchMag) * clampedMag);
        this.moveDir.addScaledVector(this.rightVec, (this.touchMoveRight / touchMag) * clampedMag);
        isMoving = true;
        touchAutoSprinting = shouldTouchAutoSprint(touchMag);
      }
    }

    const isSprinting =
      this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight') || touchAutoSprinting;
    const speed = isSprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
    this.moving = isMoving;
    this.sprinting = isMoving && isSprinting;

    const wantsJump = this.keysDown.has('Space') || this.touchJumpQueued;
    this.touchJumpQueued = false;

    if (this.grounded) {
      if (wantsJump) {
        this.verticalVelocity = JUMP_VELOCITY_MPS;
        this.grounded = false;
      } else {
        this.verticalVelocity = -0.5;
      }
    } else {
      this.verticalVelocity = Math.max(-24, this.verticalVelocity - GRAVITY_MPS2 * dt);
    }

    const res = physics.movePlayer({
      x: this.moveDir.x * speed * dt,
      y: this.verticalVelocity * dt,
      z: this.moveDir.z * speed * dt,
    });
    this.grounded = res.grounded;

    // Subtle walking head-bob synchronized with synthesized footsteps
    let bobOffsetY = 0;
    if (isMoving && this.grounded) {
      this.bobTimer += dt * (isSprinting ? 12.5 : 8.5);
      bobOffsetY = Math.sin(this.bobTimer) * (isSprinting ? 0.032 : 0.018);
      const stepCycle = Math.floor((this.bobTimer + Math.PI * 0.5) / Math.PI);
      if (stepCycle !== this.lastStepCycle && stepCycle >= 1) {
        this.lastStepCycle = stepCycle;
        this.callbacks.onFootstep?.(isSprinting);
      }
    } else {
      this.bobTimer = 0;
      this.lastStepCycle = -1;
    }

    this.camera.position.set(
      res.position.x,
      res.position.y + PLAYER_EYE_HEIGHT + bobOffsetY,
      res.position.z
    );
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('mousedown', this.handleMouseDown);
    document.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }
}
