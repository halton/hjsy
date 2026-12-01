import * as THREE from 'three';

export type WeaponType = 'greatsword' | 'bowgun';

export type DragonPartId = 'head' | 'chest' | 'leftWing' | 'rightWing' | 'tail';

export interface DragonPartState {
  id: DragonPartId;
  name: string;
  shortName: string;
  hp: number;
  maxHp: number;
  broken: boolean;
  meleeMult: number;
  rangedMult: number;
  hitRadius: number;
  worldCenter: THREE.Vector3;
}

export interface ArenaObstacle {
  id: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  jumpable: boolean;
  kind: 'pillar' | 'barricade' | 'brazier';
}

export interface DamagePopupEvent {
  worldPos: THREE.Vector3;
  amount: number;
  isWeakpoint: boolean;
  isPartBreak: boolean;
  label?: string;
}

export type InputMode = 'pc' | 'mobile';

export interface EcologyStats {
  spectatorsAlive: number;
  charredCorpses: number;
  activeRats: number;
  flamingRats: number;
  charcoalCount: number;
}
