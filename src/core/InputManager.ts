import { clamp } from './math';
import { el } from './SafeDom';
import { InputMode } from './types';

export interface FrameInput {
  moveX: number; // -1..1 (right positive)
  moveZ: number; // -1..1 (forward negative in screen/camera space, +1 backward; we normalize: +Z = forward!)
  lookDeltaX: number;
  lookDeltaY: number;
  attackHeld: boolean;
  attackJustPressed: boolean;
  attackJustReleased: boolean;
  secondaryHeld: boolean;
  secondaryJustPressed: boolean;
  jumpJustPressed: boolean;
  dodgeJustPressed: boolean;
  switchWeaponJustPressed: boolean;
  selectGreatsword: boolean;
  selectBowgun: boolean;
  toggleLockJustPressed: boolean;
  cycleTargetDelta: number;
}

export class InputManager {
  public mode: InputMode;
  public isPointerLocked = false;

  private keys: Record<string, boolean> = {};
  private lookDX = 0;
  private lookDY = 0;

  private lmbDown = false;
  private rmbDown = false;
  private attackPressedEdge = false;
  private attackReleasedEdge = false;
  private secondaryPressedEdge = false;
  private jumpEdge = false;
  private dodgeEdge = false;
  private switchEdge = false;
  private selectGS = false;
  private selectBG = false;
  private lockEdge = false;
  private cycleDelta = 0;

  private mouseDraggingLook = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // Mobile touch state
  public mobileControlsRoot: HTMLDivElement;
  public joyBaseEl: HTMLDivElement;
  public joyKnobEl: HTMLDivElement;
  public btnAttack: HTMLButtonElement;
  public btnSecondary: HTMLButtonElement;
  public btnJump: HTMLButtonElement;
  public btnDodge: HTMLButtonElement;
  public btnSwitch: HTMLButtonElement;
  public btnLock: HTMLButtonElement;
  public btnCycle: HTMLButtonElement;

  private joyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyVecX = 0;
  private joyVecY = 0;
  private readonly joyMaxRadius = 52;

  private lookTouchId: number | null = null;
  private lookTouchLastX = 0;
  private lookTouchLastY = 0;

  private attackTouchId: number | null = null;
  private attackTouchLastX = 0;
  private attackTouchLastY = 0;
  private touchAttackDown = false;
  private touchSecondaryDown = false;

  private modeListeners: Array<(mode: InputMode) => void> = [];
  private interactionCallbacks: Array<() => void> = [];
  private gameplayActive = false;

  constructor(private container: HTMLElement) {
    this.mode = this.detectInitialMode();

    // Build mobile virtual touch UI using SafeDom
    this.mobileControlsRoot = el('div', 'mobile-controls');

    // Left virtual joystick zone
    const joyZone = el('div', 'mobile-joy-zone');
    this.joyBaseEl = el('div', 'mobile-joy-base');
    const joyRing = el('div', 'mobile-joy-ring');
    this.joyKnobEl = el('div', 'mobile-joy-knob');
    this.joyBaseEl.appendChild(joyRing);
    this.joyBaseEl.appendChild(this.joyKnobEl);
    joyZone.appendChild(this.joyBaseEl);

    // Right camera touch look pad
    const lookZone = el('div', 'mobile-look-zone');

    // Right ergonomic action cluster
    const actionCluster = el('div', 'mobile-action-cluster');
    this.btnAttack = this.makeTouchBtn('m-btn m-btn-attack', '蓄力斩', '按住蓄力');
    this.btnSecondary = this.makeTouchBtn('m-btn m-btn-secondary', '横扫', '副攻击');
    this.btnJump = this.makeTouchBtn('m-btn m-btn-jump', '跳跃', '越障');
    this.btnDodge = this.makeTouchBtn('m-btn m-btn-dodge', '翻滚', '闪避');
    this.btnSwitch = this.makeTouchBtn('m-btn m-btn-switch', '切武', '大剑/重弩');
    this.btnLock = this.makeTouchBtn('m-btn m-btn-lock', '锁定', '视角');
    this.btnCycle = this.makeTouchBtn('m-btn m-btn-cycle', '部位', '切换');

    actionCluster.appendChild(this.btnAttack);
    actionCluster.appendChild(this.btnSecondary);
    actionCluster.appendChild(this.btnJump);
    actionCluster.appendChild(this.btnDodge);
    actionCluster.appendChild(this.btnSwitch);
    actionCluster.appendChild(this.btnLock);
    actionCluster.appendChild(this.btnCycle);

    this.mobileControlsRoot.appendChild(joyZone);
    this.mobileControlsRoot.appendChild(lookZone);
    this.mobileControlsRoot.appendChild(actionCluster);
    this.container.appendChild(this.mobileControlsRoot);

    this.bindDesktopEvents();
    this.bindMobileEvents(joyZone, lookZone);
    this.applyModeVisibility();
  }

  private makeTouchBtn(cls: string, mainLabel: string, subLabel: string): HTMLButtonElement {
    const b = el('button', cls);
    b.type = 'button';
    const mainSpan = el('span', 'm-btn-main', mainLabel);
    const subSpan = el('span', 'm-btn-sub', subLabel);
    b.appendChild(mainSpan);
    b.appendChild(subSpan);
    return b;
  }

  public updateWeaponButtonLabels(isBowgun: boolean): void {
    const atkMain = this.btnAttack.querySelector('.m-btn-main');
    const atkSub = this.btnAttack.querySelector('.m-btn-sub');
    const secMain = this.btnSecondary.querySelector('.m-btn-main');
    const secSub = this.btnSecondary.querySelector('.m-btn-sub');
    if (atkMain && atkSub && secMain && secSub) {
      if (isBowgun) {
        atkMain.textContent = '射击';
        atkSub.textContent = '长按龙击贯通';
        secMain.textContent = '精密瞄准';
        secSub.textContent = '弱点放大';
      } else {
        atkMain.textContent = '斩击';
        atkSub.textContent = '长按三阶蓄力';
        secMain.textContent = '旋身重斩';
        secSub.textContent = '广域连段';
      }
    }
  }

  private detectInitialMode(): InputMode {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'mobile' || params.get('mobile') === '1') {
      return 'mobile';
    }
    if (params.get('mode') === 'pc') {
      return 'pc';
    }
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const uaMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    return coarse || uaMobile ? 'mobile' : 'pc';
  }

  public setMode(mode: InputMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'mobile' && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.applyModeVisibility();
    for (let i = 0; i < this.modeListeners.length; i++) {
      this.modeListeners[i](mode);
    }
  }

  public onModeChange(cb: (mode: InputMode) => void): void {
    this.modeListeners.push(cb);
  }

  public onFirstInteraction(cb: () => void): void {
    this.interactionCallbacks.push(cb);
  }

  private fireFirstInteraction(): void {
    if (this.interactionCallbacks.length === 0) return;
    const cbs = this.interactionCallbacks.slice();
    this.interactionCallbacks.length = 0;
    for (let i = 0; i < cbs.length; i++) {
      cbs[i]();
    }
  }

  public setGameplayActive(active: boolean): void {
    this.gameplayActive = active;
    this.applyModeVisibility();
    if (!active) {
      this.resetTransientState();
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    }
  }

  public requestDesktopPointerLock(canvas: HTMLCanvasElement): void {
    if (this.mode !== 'pc' || !this.gameplayActive) return;
    if (canvas.requestPointerLock) {
      try {
        const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch (_e) {
        // Ignore sandbox pointer lock rejection; drag-look fallback still works
      }
    }
  }

  private applyModeVisibility(): void {
    const showMobile = this.mode === 'mobile' && this.gameplayActive;
    this.mobileControlsRoot.style.display = showMobile ? 'block' : 'none';
  }

  private resetTransientState(): void {
    this.lmbDown = false;
    this.rmbDown = false;
    this.touchAttackDown = false;
    this.touchSecondaryDown = false;
    this.joyTouchId = null;
    this.lookTouchId = null;
    this.attackTouchId = null;
    this.joyVecX = 0;
    this.joyVecY = 0;
    this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
  }

  private bindDesktopEvents(): void {
    window.addEventListener('keydown', (e) => {
      this.fireFirstInteraction();
      if (!this.gameplayActive) return;

      const code = e.code;
      const wasDown = !!this.keys[code];
      this.keys[code] = true;

      if (!wasDown) {
        if (code === 'Space') {
          this.jumpEdge = true;
          e.preventDefault();
        } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyL') {
          this.dodgeEdge = true;
          e.preventDefault();
        } else if (code === 'KeyQ') {
          this.switchEdge = true;
        } else if (code === 'Digit1') {
          this.selectGS = true;
        } else if (code === 'Digit2') {
          this.selectBG = true;
        } else if (code === 'Tab' || code === 'KeyR') {
          this.lockEdge = true;
          e.preventDefault();
        } else if (code === 'KeyE') {
          this.cycleDelta += 1;
        } else if (code === 'KeyJ') {
          this.lmbDown = true;
          this.attackPressedEdge = true;
        } else if (code === 'KeyK') {
          this.rmbDown = true;
          this.secondaryPressedEdge = true;
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      const code = e.code;
      this.keys[code] = false;
      if (code === 'KeyJ' && this.lmbDown) {
        this.lmbDown = false;
        this.attackReleasedEdge = true;
      }
      if (code === 'KeyK') {
        this.rmbDown = false;
      }
    });

    window.addEventListener('blur', () => {
      this.keys = {};
      if (this.lmbDown) {
        this.lmbDown = false;
        this.attackReleasedEdge = true;
      }
      this.rmbDown = false;
      this.mouseDraggingLook = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = !!document.pointerLockElement;
    });

    this.container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    this.container.addEventListener('mousedown', (e) => {
      this.fireFirstInteraction();
      if (!this.gameplayActive || this.mode !== 'pc') return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.hud-interactive')) return;

      const canvas = this.container.querySelector('canvas');
      if (canvas && !this.isPointerLocked) {
        this.requestDesktopPointerLock(canvas);
      }

      if (e.button === 0) {
        this.lmbDown = true;
        this.attackPressedEdge = true;
        this.mouseDraggingLook = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (e.button === 1) {
        this.lockEdge = true;
        e.preventDefault();
      } else if (e.button === 2) {
        this.rmbDown = true;
        this.secondaryPressedEdge = true;
        this.mouseDraggingLook = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.lmbDown) {
        this.lmbDown = false;
        this.attackReleasedEdge = true;
      } else if (e.button === 2) {
        this.rmbDown = false;
      }
      if (!this.lmbDown && !this.rmbDown) {
        this.mouseDraggingLook = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.gameplayActive || this.mode !== 'pc') return;
      if (this.isPointerLocked) {
        this.lookDX += e.movementX;
        this.lookDY += e.movementY;
      } else if (this.mouseDraggingLook) {
        this.lookDX += (e.clientX - this.lastMouseX) * 1.35;
        this.lookDY += (e.clientY - this.lastMouseY) * 1.35;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.gameplayActive || this.mode !== 'pc') return;
        if (Math.abs(e.deltaY) > 4) {
          this.cycleDelta += e.deltaY > 0 ? 1 : -1;
        }
      },
      { passive: true }
    );
  }

  private bindMobileEvents(joyZone: HTMLElement, lookZone: HTMLElement): void {
    // Auto-switch to mobile if real touch occurs on canvas/HUD
    window.addEventListener(
      'touchstart',
      () => {
        this.fireFirstInteraction();
        if (this.mode !== 'mobile') {
          this.setMode('mobile');
        }
      },
      { passive: true }
    );

    // Floating / adaptive left joystick
    joyZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (this.joyTouchId !== null) return;
        const t = e.changedTouches[0];
        this.joyTouchId = t.identifier;
        const rect = this.joyBaseEl.getBoundingClientRect();
        this.joyOriginX = rect.left + rect.width * 0.5;
        this.joyOriginY = rect.top + rect.height * 0.5;
        this.updateJoystickFromPoint(t.clientX, t.clientY);
      },
      { passive: false }
    );

    joyZone.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.joyTouchId) {
            this.updateJoystickFromPoint(t.clientX, t.clientY);
          }
        }
      },
      { passive: false }
    );

    const endJoy = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          this.joyTouchId = null;
          this.joyVecX = 0;
          this.joyVecY = 0;
          this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
        }
      }
    };
    joyZone.addEventListener('touchend', endJoy);
    joyZone.addEventListener('touchcancel', endJoy);

    // Right-half screen touch look
    lookZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (this.lookTouchId !== null) return;
        const t = e.changedTouches[0];
        this.lookTouchId = t.identifier;
        this.lookTouchLastX = t.clientX;
        this.lookTouchLastY = t.clientY;
      },
      { passive: false }
    );

    lookZone.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.lookTouchId) {
            this.lookDX += (t.clientX - this.lookTouchLastX) * 2.1;
            this.lookDY += (t.clientY - this.lookTouchLastY) * 2.1;
            this.lookTouchLastX = t.clientX;
            this.lookTouchLastY = t.clientY;
          }
        }
      },
      { passive: false }
    );

    const endLook = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.lookTouchId) {
          this.lookTouchId = null;
        }
      }
    };
    lookZone.addEventListener('touchend', endLook);
    lookZone.addEventListener('touchcancel', endLook);

    // Primary Attack + hold-to-charge + drag-to-fine-aim
    this.btnAttack.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        this.attackTouchId = t.identifier;
        this.attackTouchLastX = t.clientX;
        this.attackTouchLastY = t.clientY;
        this.touchAttackDown = true;
        this.attackPressedEdge = true;
        this.btnAttack.classList.add('active');
      },
      { passive: false }
    );

    this.btnAttack.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.attackTouchId) {
            this.lookDX += (t.clientX - this.attackTouchLastX) * 1.5;
            this.lookDY += (t.clientY - this.attackTouchLastY) * 1.5;
            this.attackTouchLastX = t.clientX;
            this.attackTouchLastY = t.clientY;
          }
        }
      },
      { passive: false }
    );

    const endAtk = (e: TouchEvent) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.attackTouchId) {
          this.attackTouchId = null;
          if (this.touchAttackDown) {
            this.touchAttackDown = false;
            this.attackReleasedEdge = true;
          }
          this.btnAttack.classList.remove('active');
        }
      }
    };
    this.btnAttack.addEventListener('touchend', endAtk, { passive: false });
    this.btnAttack.addEventListener('touchcancel', endAtk, { passive: false });

    // Also support click/pointer fallback on mobile buttons for simulator testing
    this.bindTapOrHoldButton(
      this.btnSecondary,
      () => {
        this.touchSecondaryDown = true;
        this.secondaryPressedEdge = true;
      },
      () => {
        this.touchSecondaryDown = false;
      }
    );
    this.bindTapButton(this.btnJump, () => {
      this.jumpEdge = true;
    });
    this.bindTapButton(this.btnDodge, () => {
      this.dodgeEdge = true;
    });
    this.bindTapButton(this.btnSwitch, () => {
      this.switchEdge = true;
    });
    this.bindTapButton(this.btnLock, () => {
      this.lockEdge = true;
    });
    this.bindTapButton(this.btnCycle, () => {
      this.cycleDelta += 1;
    });
  }

  private bindTapButton(btn: HTMLButtonElement, onTrigger: () => void): void {
    let touched = false;
    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        touched = true;
        btn.classList.add('active');
        onTrigger();
      },
      { passive: false }
    );
    const release = (e: TouchEvent) => {
      e.preventDefault();
      btn.classList.remove('active');
    };
    btn.addEventListener('touchend', release, { passive: false });
    btn.addEventListener('touchcancel', release, { passive: false });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (touched) {
        touched = false;
        return;
      }
      onTrigger();
    });
  }

  private bindTapOrHoldButton(
    btn: HTMLButtonElement,
    onDown: () => void,
    onUp: () => void
  ): void {
    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('active');
        onDown();
      },
      { passive: false }
    );
    const up = (e: TouchEvent) => {
      e.preventDefault();
      btn.classList.remove('active');
      onUp();
    };
    btn.addEventListener('touchend', up, { passive: false });
    btn.addEventListener('touchcancel', up, { passive: false });
  }

  private updateJoystickFromPoint(clientX: number, clientY: number): void {
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.joyMaxRadius);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.001 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clamped : 0;
    this.joyKnobEl.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0px)`;

    const norm = clamped / this.joyMaxRadius;
    if (norm < 0.1) {
      this.joyVecX = 0;
      this.joyVecY = 0;
    } else {
      this.joyVecX = Math.cos(angle) * norm;
      this.joyVecY = Math.sin(angle) * norm;
    }
  }

  public poll(): FrameInput {
    let kx = 0;
    let kz = 0;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) kx += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) kx -= 1;
    if (this.keys['KeyW'] || this.keys['ArrowUp']) kz += 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) kz -= 1;

    if (kx !== 0 || kz !== 0) {
      const len = Math.hypot(kx, kz);
      kx /= len;
      kz /= len;
    }

    // Combine keyboard & mobile joystick (+Z means forward into camera look direction)
    const moveX = clamp(kx + this.joyVecX, -1, 1);
    const moveZ = clamp(kz - this.joyVecY, -1, 1);

    if (this.keys['ArrowLeft'] && !this.keys['KeyA']) {
      // arrow keys already mapped to movement
    }

    const out: FrameInput = {
      moveX,
      moveZ,
      lookDeltaX: this.lookDX,
      lookDeltaY: this.lookDY,
      attackHeld: this.lmbDown || this.touchAttackDown,
      attackJustPressed: this.attackPressedEdge,
      attackJustReleased: this.attackReleasedEdge,
      secondaryHeld: this.rmbDown || this.touchSecondaryDown,
      secondaryJustPressed: this.secondaryPressedEdge,
      jumpJustPressed: this.jumpEdge,
      dodgeJustPressed: this.dodgeEdge,
      switchWeaponJustPressed: this.switchEdge,
      selectGreatsword: this.selectGS,
      selectBowgun: this.selectBG,
      toggleLockJustPressed: this.lockEdge,
      cycleTargetDelta: this.cycleDelta,
    };

    this.lookDX = 0;
    this.lookDY = 0;
    this.attackPressedEdge = false;
    this.attackReleasedEdge = false;
    this.secondaryPressedEdge = false;
    this.jumpEdge = false;
    this.dodgeEdge = false;
    this.switchEdge = false;
    this.selectGS = false;
    this.selectBG = false;
    this.lockEdge = false;
    this.cycleDelta = 0;

    return out;
  }
}
