import * as THREE from 'three';
import { inferRelicKind } from './relics.js';
import { mulberry32 } from './seasons.js';

const KIND_PALETTE = {
  amber_bottle: 0xf6d58e,
  chrono_watch: 0x7be3f6,
  wind_chime: 0xaef6ff,
  snow_seal: 0xe2eefc,
  stone_lantern: 0xffc978,
  arch: 0x94a3b8,
  monolith: 0xc4b5fd,
  bonsai: 0x6ee7b7,
  paper_boat: 0xfff8dc,
  hourglass: 0xfbbf24,
  crescent: 0xfde68a,
  bell: 0xf9a8d4,
  autumn_leaf: 0xf97316
};

const AIRBORNE_KINDS = new Set(['wind_chime', 'paper_boat', 'hourglass', 'crescent', 'bell', 'autumn_leaf']);

export function buildPlacedRelicItem(relic, idx, totalCount, particleTex) {
  const kind = inferRelicKind(relic);
  const colorHex = KIND_PALETTE[kind] || 0xf6d58e;
  const isAirborne = AIRBORNE_KINDS.has(kind);

  let hash = 0;
  const keyStr = String(relic.id || relic.name || kind || idx);
  for (let i = 0; i < keyStr.length; i++) hash = (hash * 31 + keyStr.charCodeAt(i)) | 0;
  const rand = mulberry32(Math.abs(hash) + 409 + idx * 17);

  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.42,
    roughness: 0.34,
    metalness: 0.2,
    flatShading: true
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x8fa3b8, roughness: 0.82, flatShading: true });

  if (kind === 'amber_bottle') {
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 0.19, 7), mat);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.038, 0.05, 6), trimMat);
    cap.position.y = 0.12;
    group.add(bottle, cap);
  } else if (kind === 'chrono_watch') {
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.016, 8, 24), mat);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 20), mat);
    r2.rotation.x = Math.PI / 2;
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    group.add(r1, r2, core);
  } else if (kind === 'wind_chime') {
    const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.12, 6), trimMat);
    topCone.position.y = 0.08;
    const botCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.058, 0), mat);
    botCrystal.position.y = -0.06;
    group.add(topCone, botCrystal);
  } else if (kind === 'snow_seal') {
    const c1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), mat);
    const c2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), mat);
    c2.position.set(0.06, -0.03, 0.04);
    c2.rotation.z = 0.5;
    group.add(c1, c2);
  } else if (kind === 'stone_lantern') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.05, 6), trimMat);
    base.position.y = -0.07;
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), mat);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.07, 6), trimMat);
    roof.position.y = 0.075;
    group.add(base, lamp, roof);
  } else if (kind === 'arch') {
    const leftP = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.045), trimMat);
    leftP.position.set(-0.075, 0, 0);
    const rightP = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.045), trimMat);
    rightP.position.set(0.075, 0, 0);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.05), mat);
    lintel.position.set(0, 0.09, 0);
    group.add(leftP, rightP, lintel);
  } else if (kind === 'monolith') {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.04), trimMat);
    slab.rotation.z = -0.14;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.01, 6, 20), mat);
    ring.rotation.x = Math.PI / 3;
    group.add(slab, ring);
  } else if (kind === 'bonsai') {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.028, 0.18, 5), trimMat);
    const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.016, 0.11, 5), trimMat);
    b1.position.set(0.045, 0.04, 0);
    b1.rotation.z = -0.65;
    const bud = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), mat);
    bud.position.set(0.075, 0.09, 0);
    group.add(stem, b1, bud);
  } else if (kind === 'paper_boat') {
    const hull = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.065, 4), mat);
    hull.rotation.x = Math.PI;
    hull.scale.set(1.3, 0.7, 0.75);
    const sail = new THREE.Mesh(new THREE.TetrahedronGeometry(0.06, 0), mat);
    sail.position.y = 0.045;
    group.add(hull, sail);
  } else if (kind === 'hourglass') {
    const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.11, 8), mat);
    topCone.rotation.x = Math.PI;
    topCone.position.y = 0.055;
    const botCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.11, 8), mat);
    botCone.position.y = -0.055;
    group.add(topCone, botCone);
  } else if (kind === 'crescent') {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.022, 8, 24, Math.PI * 1.25), mat);
    arc.rotation.z = 0.4;
    group.add(arc);
  } else if (kind === 'autumn_leaf') {
    const blade = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), mat);
    blade.scale.set(1.15, 0.22, 1.55);
    blade.rotation.z = 0.35;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.11, 5), trimMat);
    stem.position.set(0, -0.02, -0.14);
    stem.rotation.x = Math.PI / 2;
    group.add(blade, stem);
  } else {
    const bellBody = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.16, 10, 1, true), mat);
    const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), trimMat);
    clapper.position.y = -0.075;
    group.add(bellBody, clapper);
  }

  const aura = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: particleTex,
      color: colorHex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  aura.scale.setScalar(0.55);
  group.add(aura);

  const angle = (idx / Math.max(1, Math.min(12, totalCount))) * Math.PI * 2 + rand() * 0.5;
  const radius = isAirborne ? (1.15 + (idx % 3) * 0.35) : (0.62 + (idx % 3) * 0.28);
  const baseY = isAirborne
    ? (1.15 + (idx % 3) * 0.28 + (rand() - 0.5) * 0.14)
    : (0.72 + (1 - (radius - 0.62) * 0.45) * 0.85 + (rand() - 0.5) * 0.12);
  group.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);

  return {
    group,
    aura,
    baseY,
    isAirborne,
    lag: 0.2 + (idx % 5) * 0.18,
    rotSpeed: 0.01 + rand() * 0.012
  };
}
