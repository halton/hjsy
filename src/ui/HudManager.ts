import * as THREE from 'three';
import { clamp } from '../core/math';
import { clearChildren, el } from '../core/SafeDom';
import { DamagePopupEvent, DragonPartState, EcologyStats, InputMode, WeaponType } from '../core/types';
import { AshDragon } from '../entities/AshDragon';
import { Hunter } from '../entities/Hunter';

interface FloatingNumberItem {
  node: HTMLDivElement;
  worldPos: THREE.Vector3;
  age: number;
  life: number;
}

export class HudManager {
  public root: HTMLDivElement;

  // Portrait orientation guard for mobile landscape play
  private portraitGuard: HTMLDivElement;

  // Title / Start screen
  private titleOverlay: HTMLDivElement;
  private startBtn: HTMLButtonElement;

  // Top Boss Header & 5-Part Break Status Strip
  private bossHeader: HTMLDivElement;
  private bossSubStatus: HTMLSpanElement;
  private partCards: Record<
    string,
    { card: HTMLDivElement; barFill: HTMLDivElement; stateText: HTMLSpanElement }
  > = {};

  // Top-right Quick Utility Bar (Audio Mute, PC/Mobile Mode Switch, Fullscreen, Ecology Counter)
  private muteBtn: HTMLButtonElement;
  private modeToggleBtn: HTMLButtonElement;
  private fullscreenBtn: HTMLButtonElement;
  private ecoStatusPill: HTMLDivElement;

  // Bottom-left Hunter Status + Weapon + Charge Gauge
  private hpFill: HTMLDivElement;
  private hpValText: HTMLSpanElement;
  private stamFill: HTMLDivElement;
  private weaponNameText: HTMLSpanElement;
  private weaponSubText: HTMLSpanElement;
  private chargeBarWrap: HTMLDivElement;
  private chargeFill: HTMLDivElement;

  // Desktop-only keybind bar (strictly hidden in mobile mode!)
  private pcKeybindBar: HTMLDivElement;

  // Center Bowgun Aim Reticle & 3D Lock-On Diamond
  private bowgunCrosshair: HTMLDivElement;
  private lockReticle: HTMLDivElement;
  private lockReticleLabel: HTMLSpanElement;

  // Cinematic Part-Break Banner & Ecology Event Toast
  private partBreakBanner: HTMLDivElement;
  private partBreakTitle: HTMLDivElement;
  private partBreakSub: HTMLDivElement;
  private bannerTimer = 0;

  private ecoToast: HTMLDivElement;
  private toastTimer = 0;

  // Result Overlay (Victory / Defeat)
  private resultOverlay: HTMLDivElement;
  private resultTitle: HTMLDivElement;
  private resultDesc: HTMLDivElement;
  private retryBtn: HTMLButtonElement;

  // Floating Damage Numbers
  private dmgLayer: HTMLDivElement;
  private popups: FloatingNumberItem[] = [];
  private _proj = new THREE.Vector3();

  public onStartHunt?: () => void;
  public onRetryHunt?: () => void;
  public onToggleMute?: () => boolean;
  public onToggleInputMode?: () => void;

  constructor(container: HTMLElement, parts: DragonPartState[], initialMode: InputMode) {
    this.root = el('div', 'hud-root');
    container.appendChild(this.root);

    // 1. Mobile Portrait -> Landscape Prompt Overlay
    this.portraitGuard = el('div', 'portrait-guard');
    const pgBox = el('div', 'portrait-guard-card');
    pgBox.appendChild(el('div', 'pg-icon', '⟳'));
    pgBox.appendChild(el('div', 'pg-title', '请旋转设备至横屏模式'));
    pgBox.appendChild(
      el('div', 'pg-sub', '《灰烬狩域》针对横屏视野与双拇指狩猎操控深度定制')
    );
    this.portraitGuard.appendChild(pgBox);
    this.root.appendChild(this.portraitGuard);

    // 2. Top Boss Part-Break HUD
    this.bossHeader = el('div', 'boss-hud');
    const titleRow = el('div', 'boss-title-row');
    titleRow.appendChild(el('span', 'boss-name', '烬灭古龙 · 瓦尔格隆'));
    this.bossSubStatus = el('span', 'boss-goal', '狩猎目标：击破全部 5 个龙躯部位 (0/5)');
    titleRow.appendChild(this.bossSubStatus);
    this.bossHeader.appendChild(titleRow);

    const partsRow = el('div', 'boss-parts-row');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const card = el('div', 'part-card');
      const top = el('div', 'part-card-top');
      top.appendChild(el('span', 'part-name', p.name));
      const st = el('span', 'part-state', '完好');
      top.appendChild(st);

      const track = el('div', 'part-bar-track');
      const fill = el('div', 'part-bar-fill');
      track.appendChild(fill);

      card.appendChild(top);
      card.appendChild(track);
      partsRow.appendChild(card);
      this.partCards[p.id] = { card, barFill: fill, stateText: st };
    }
    this.bossHeader.appendChild(partsRow);
    this.root.appendChild(this.bossHeader);

    // 3. Top-right utility buttons + live ecology badge
    const topRight = el('div', 'hud-top-right hud-interactive');
    this.ecoStatusPill = el('div', 'eco-pill', '看台生态：观众欢呼中');
    this.muteBtn = el('button', 'hud-pill-btn', '音效: 开');
    this.muteBtn.type = 'button';
    this.modeToggleBtn = el(
      'button',
      'hud-pill-btn',
      initialMode === 'mobile' ? '操控: 触屏横屏' : '操控: PC键鼠'
    );
    this.modeToggleBtn.type = 'button';
    this.fullscreenBtn = el('button', 'hud-pill-btn', '全屏');
    this.fullscreenBtn.type = 'button';

    topRight.appendChild(this.ecoStatusPill);
    topRight.appendChild(this.modeToggleBtn);
    topRight.appendChild(this.muteBtn);
    topRight.appendChild(this.fullscreenBtn);
    this.root.appendChild(topRight);

    this.muteBtn.addEventListener('click', () => {
      if (this.onToggleMute) {
        const muted = this.onToggleMute();
        this.muteBtn.textContent = muted ? '音效: 关' : '音效: 开';
      }
    });
    this.modeToggleBtn.addEventListener('click', () => {
      if (this.onToggleInputMode) this.onToggleInputMode();
    });
    this.fullscreenBtn.addEventListener('click', () => {
      const docEl = document.documentElement;
      if (!document.fullscreenElement && docEl.requestFullscreen) {
        docEl.requestFullscreen().catch(() => {});
      } else if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    });

    // 4. Bottom-left Hunter Status Panel
    const hunterHud = el('div', 'hunter-hud');
    const hpRow = el('div', 'stat-row');
    hpRow.appendChild(el('span', 'stat-label', '体力'));
    const hpTrack = el('div', 'stat-track hp-track');
    this.hpFill = el('div', 'stat-fill hp-fill');
    hpTrack.appendChild(this.hpFill);
    hpRow.appendChild(hpTrack);
    this.hpValText = el('span', 'stat-val', '100');
    hpRow.appendChild(this.hpValText);

    const stamRow = el('div', 'stat-row');
    stamRow.appendChild(el('span', 'stat-label', '耐力'));
    const stamTrack = el('div', 'stat-track stam-track');
    this.stamFill = el('div', 'stat-fill stam-fill');
    stamTrack.appendChild(this.stamFill);
    stamRow.appendChild(stamTrack);

    const weaponCard = el('div', 'weapon-badge');
    this.weaponNameText = el('span', 'weapon-title', '【近战】灰烬符文大剑');
    this.weaponSubText = el('span', 'weapon-sub', '擅长：断尾 / 破角 · 长按三阶蓄力重劈');
    weaponCard.appendChild(this.weaponNameText);
    weaponCard.appendChild(this.weaponSubText);

    this.chargeBarWrap = el('div', 'charge-wrap');
    this.chargeFill = el('div', 'charge-fill');
    this.chargeBarWrap.appendChild(this.chargeFill);

    hunterHud.appendChild(hpRow);
    hunterHud.appendChild(stamRow);
    hunterHud.appendChild(weaponCard);
    hunterHud.appendChild(this.chargeBarWrap);
    this.root.appendChild(hunterHud);

    // 5. PC Desktop Keybind Bar (Hidden on Mobile!)
    this.pcKeybindBar = el('div', 'pc-keybind-bar');
    const binds = [
      ['WASD', '自由移动(可走近看台)'],
      ['Space', '跳跃越障'],
      ['Shift', '翻滚无敌'],
      ['左键', '攻击/长按蓄力'],
      ['右键', '旋斩/重弩瞄准'],
      ['Q / 1·2', '切换大剑/重弩'],
      ['Tab', '锁定巨龙'],
      ['E / 滚轮', '切换锁定部位'],
    ];
    for (let i = 0; i < binds.length; i++) {
      const item = el('div', 'kb-item');
      item.appendChild(el('kbd', 'kb-key', binds[i][0]));
      item.appendChild(el('span', 'kb-desc', binds[i][1]));
      this.pcKeybindBar.appendChild(item);
    }
    this.root.appendChild(this.pcKeybindBar);

    // 6. Crosshair & 3D Lock-On Diamond
    this.bowgunCrosshair = el('div', 'bowgun-crosshair');
    this.bowgunCrosshair.appendChild(el('div', 'ch-ring'));
    this.bowgunCrosshair.appendChild(el('div', 'ch-dot'));
    this.root.appendChild(this.bowgunCrosshair);

    this.lockReticle = el('div', 'lock-reticle');
    this.lockReticle.appendChild(el('div', 'lock-diamond'));
    this.lockReticleLabel = el('span', 'lock-label', '头部龙角');
    this.lockReticle.appendChild(this.lockReticleLabel);
    this.root.appendChild(this.lockReticle);

    // 7. Part-Break Banner & Ecological Toast
    this.partBreakBanner = el('div', 'part-break-banner');
    this.partBreakTitle = el('div', 'pbb-title', '部位击破！');
    this.partBreakSub = el('div', 'pbb-sub', '头部龙角 已被粉碎，巨龙陷入失衡倒地！');
    this.partBreakBanner.appendChild(this.partBreakTitle);
    this.partBreakBanner.appendChild(this.partBreakSub);
    this.root.appendChild(this.partBreakBanner);

    this.ecoToast = el('div', 'eco-toast');
    this.root.appendChild(this.ecoToast);

    // 8. Floating Damage Layer
    this.dmgLayer = el('div', 'dmg-layer');
    this.root.appendChild(this.dmgLayer);

    // 9. Title Start Overlay
    this.titleOverlay = el('div', 'modal-overlay hud-interactive');
    const titleCard = el('div', 'title-card');
    titleCard.appendChild(el('div', 'title-eyebrow', 'ASHEN HUNTING GROUNDS · 主狩猎模式'));
    titleCard.appendChild(el('h1', 'title-main', '灰 烬 狩 域'));
    titleCard.appendChild(
      el(
        'p',
        'title-tagline',
        '切换【灰烬大剑】与【猎龙重弩】，跃过遗迹断柱，逐一击破烬灭古龙的五大躯干部位！小心看台——龙焰会点燃观众引来食腐鼠群。'
      )
    );
    this.startBtn = el('button', 'primary-cta-btn', '踏入狩域 · 开始讨伐');
    this.startBtn.type = 'button';
    titleCard.appendChild(this.startBtn);
    this.titleOverlay.appendChild(titleCard);
    this.root.appendChild(this.titleOverlay);

    this.startBtn.addEventListener('click', () => {
      this.titleOverlay.style.display = 'none';
      if (this.onStartHunt) this.onStartHunt();
    });

    // 10. Victory / Defeat Modal
    this.resultOverlay = el('div', 'modal-overlay hud-interactive');
    this.resultOverlay.style.display = 'none';
    const resCard = el('div', 'title-card');
    this.resultTitle = el('h2', 'title-main', '狩 猎 达 成');
    this.resultDesc = el('p', 'title-tagline', '');
    this.retryBtn = el('button', 'primary-cta-btn', '再次讨伐');
    this.retryBtn.type = 'button';
    resCard.appendChild(this.resultTitle);
    resCard.appendChild(this.resultDesc);
    resCard.appendChild(this.retryBtn);
    this.resultOverlay.appendChild(resCard);
    this.root.appendChild(this.resultOverlay);

    this.retryBtn.addEventListener('click', () => {
      this.resultOverlay.style.display = 'none';
      if (this.onRetryHunt) this.onRetryHunt();
    });

    this.setInputMode(initialMode);
  }

  public setInputMode(mode: InputMode): void {
    this.pcKeybindBar.style.display = mode === 'pc' ? 'flex' : 'none';
    this.modeToggleBtn.textContent = mode === 'mobile' ? '操控: 触屏横屏' : '操控: PC键鼠';
    this.root.setAttribute('data-input-mode', mode);
  }

  public showPartBreakBanner(partName: string, brokenCount: number, totalCount: number): void {
    this.partBreakTitle.textContent = `【部位击破】${partName} 已摧毁！`;
    this.partBreakSub.textContent =
      brokenCount >= totalCount
        ? '五大部位全数击破！烬灭古龙彻底崩溃！'
        : `巨龙重创失衡倒地！当前击破进度 ${brokenCount} / ${totalCount}`;
    this.partBreakBanner.classList.add('visible');
    this.bannerTimer = 3.2;
  }

  public showEcologyToast(message: string): void {
    this.ecoToast.textContent = message;
    this.ecoToast.classList.add('visible');
    this.toastTimer = 3.4;
  }

  public spawnDamageNumber(ev: DamagePopupEvent): void {
    const cls = ev.isPartBreak
      ? 'dmg-num dmg-break'
      : ev.isWeakpoint
      ? 'dmg-num dmg-weak'
      : 'dmg-num';
    const txt = ev.label ? `${ev.amount} ${ev.label}` : String(ev.amount);
    const node = el('div', cls, txt);
    this.dmgLayer.appendChild(node);
    this.popups.push({
      node,
      worldPos: ev.worldPos.clone(),
      age: 0,
      life: 0.95,
    });
  }

  public showHuntResult(victory: boolean, elapsedSec: number, eco: EcologyStats): void {
    const mins = Math.floor(elapsedSec / 60);
    const secs = Math.floor(elapsedSec % 60);
    const timeStr = `${mins}分${secs < 10 ? '0' : ''}${secs}秒`;
    this.resultTitle.textContent = victory ? '狩 猎 达 成' : '力 尽 倒 下';
    this.resultDesc.textContent = victory
      ? `讨伐用时 ${timeStr} · 成功击破烬灭古龙全部 5 个部位！（场边化为焦炭老鼠：${eco.charcoalCount} 只）`
      : `讨伐耗时 ${timeStr} · 重整态势，活用翻滚无敌帧与跳跃越障再次挑战巨龙！`;
    this.resultOverlay.style.display = 'flex';
  }

  public hideOverlaysForIconRender(): void {
    this.root.style.display = 'none';
  }

  public update(
    dt: number,
    hunter: Hunter,
    dragon: AshDragon,
    lockedOn: boolean,
    lockedPart: DragonPartState,
    camera: THREE.PerspectiveCamera,
    eco: EcologyStats,
    mode: InputMode
  ): void {
    // Portrait warning check when in mobile mode
    const isPortraitMobile = mode === 'mobile' && window.innerHeight > window.innerWidth * 1.05;
    this.portraitGuard.style.display = isPortraitMobile ? 'flex' : 'none';

    // Hunter bars
    const hpPct = clamp((hunter.hp / hunter.maxHp) * 100, 0, 100);
    this.hpFill.style.width = `${hpPct.toFixed(1)}%`;
    this.hpValText.textContent = `${Math.ceil(hunter.hp)}`;

    const stamPct = clamp((hunter.stamina / hunter.maxStamina) * 100, 0, 100);
    this.stamFill.style.width = `${stamPct.toFixed(1)}%`;

    // Weapon & charge UI
    if (hunter.weapon === 'greatsword') {
      this.weaponNameText.textContent = '【近战】灰烬符文大剑';
      this.weaponSubText.textContent = '擅长：断尾 / 破角 · 长按蓄力三阶重劈';
      this.bowgunCrosshair.style.display = 'none';
    } else {
      this.weaponNameText.textContent = '【远程】猎龙熔火重弩';
      this.weaponSubText.textContent = '擅长：破双翼 / 贯通胸腔焰核';
      this.bowgunCrosshair.style.display = 'block';
    }

    if (hunter.chargeTime > 0.05) {
      this.chargeBarWrap.style.opacity = '1';
      const maxC = hunter.weapon === 'greatsword' ? 1.45 : 0.65;
      const pct = clamp((hunter.chargeTime / maxC) * 100, 0, 100);
      this.chargeFill.style.width = `${pct.toFixed(1)}%`;
      this.chargeFill.setAttribute('data-tier', String(hunter.chargeTier));
    } else {
      this.chargeBarWrap.style.opacity = '0';
      this.chargeFill.style.width = '0%';
    }

    // Dragon 5-Part Break Status
    const brokenCount = dragon.getBrokenCount();
    this.bossSubStatus.textContent = `狩猎目标：击破全部 5 个龙躯部位 (${brokenCount}/${dragon.parts.length})`;

    for (let i = 0; i < dragon.parts.length; i++) {
      const p = dragon.parts[i];
      const ui = this.partCards[p.id];
      if (!ui) continue;
      const pct = clamp((p.hp / p.maxHp) * 100, 0, 100);
      ui.barFill.style.width = `${pct.toFixed(1)}%`;
      ui.card.classList.toggle('broken', p.broken);
      ui.card.classList.toggle('targeted', lockedOn && lockedPart.id === p.id);
      ui.stateText.textContent = p.broken ? '已击破' : `${Math.ceil(pct)}%`;
    }

    // Ecology status summary pill
    if (eco.flamingRats > 0) {
      this.ecoStatusPill.textContent = `看台生态：${eco.flamingRats} 只火鼠正带火逃窜！`;
    } else if (eco.charredCorpses > 0 && eco.activeRats > 0) {
      this.ecoStatusPill.textContent = `看台生态：鼠群(${eco.activeRats})正啃食焦尸`;
    } else if (eco.charcoalCount > 0) {
      this.ecoStatusPill.textContent = `看台生态：焦炭鼠 ${eco.charcoalCount} · 幸存观众 ${eco.spectatorsAlive}`;
    } else {
      this.ecoStatusPill.textContent = `看台生态：观众(${eco.spectatorsAlive})观战助威`;
    }

    // 3D Lock-On Reticle projection
    if (lockedOn && dragon.aiState !== 'slain') {
      this._proj.copy(lockedPart.worldCenter).project(camera);
      if (this._proj.z < 1) {
        const sx = (this._proj.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-this._proj.y * 0.5 + 0.5) * window.innerHeight;
        this.lockReticle.style.display = 'flex';
        this.lockReticle.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0px)`;
        this.lockReticleLabel.textContent = lockedPart.broken
          ? `${lockedPart.shortName}(已破)`
          : lockedPart.name;
      } else {
        this.lockReticle.style.display = 'none';
      }
    } else {
      this.lockReticle.style.display = 'none';
    }

    // Timers for banners & floating damage numbers
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.partBreakBanner.classList.remove('visible');
      }
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.ecoToast.classList.remove('visible');
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const item = this.popups[i];
      item.age += dt;
      if (item.age >= item.life) {
        if (item.node.parentNode) item.node.parentNode.removeChild(item.node);
        this.popups.splice(i, 1);
        continue;
      }
      item.worldPos.y += dt * 1.45;
      this._proj.copy(item.worldPos).project(camera);
      if (this._proj.z >= 1) {
        item.node.style.opacity = '0';
      } else {
        const sx = (this._proj.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-this._proj.y * 0.5 + 0.5) * window.innerHeight;
        const alpha = 1 - Math.pow(item.age / item.life, 1.8);
        item.node.style.opacity = alpha.toFixed(2);
        item.node.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0px)`;
      }
    }
  }

  public clearPopups(): void {
    clearChildren(this.dmgLayer);
    this.popups.length = 0;
  }
}
