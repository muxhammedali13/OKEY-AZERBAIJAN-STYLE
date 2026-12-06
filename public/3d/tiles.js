// Daşlar: InstancedMesh (bir çəkiliş çağırışı ilə bütün daşlar), hər daş üçün animasiya.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ATLAS, CELL_BLANK } from './textures.js';

export const TILE = { W: 1, H: 1.4, D: 0.5 };
const CAP = 256;

const easeOutBack = t => { const c1 = 1.35, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class TileSystem {
  constructor(scene, atlas) {
    const { W, H, D } = TILE;
    // Gövdə: yumşaq künclü blok, alt tərəfi bir az tünd (vertex rəngi)
    const body = new RoundedBoxGeometry(W, D, H, 4, 0.13);
    const pos = body.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const k = (pos.getY(i) + D / 2) / D; // 0 alt, 1 üst
      const v = 0.62 + 0.38 * Math.pow(k, 0.7);
      col[i * 3] = v; col[i * 3 + 1] = v * 0.985; col[i * 3 + 2] = v * 0.95;
    }
    body.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xe9dcbc, vertexColors: true, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.3, envMapIntensity: 0.6
    });
    this.body = new THREE.InstancedMesh(body, bodyMat, CAP);
    this.body.castShadow = true; this.body.receiveShadow = true;
    this.body.frustumCulled = false;

    // Üz: atlasdan hissə (hər nüsxə üçün aCell atributu)
    const face = new THREE.PlaneGeometry(W * 0.86, H * 0.88);
    face.rotateX(-Math.PI / 2);
    face.translate(0, D / 2 + 0.004, 0);
    this.cellAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP).fill(CELL_BLANK), 1);
    face.setAttribute('aCell', this.cellAttr);
    const faceMat = new THREE.MeshPhysicalMaterial({
      map: atlas, bumpMap: atlas, bumpScale: -1.2, roughness: 0.62, clearcoat: 0.18, clearcoatRoughness: 0.4, envMapIntensity: 0.35,
      polygonOffset: true, polygonOffsetFactor: -2
    });
    const uvFix = `vec2 aUv = vec2((mod(aCell, ${ATLAS.cols}.0) + uv.x) / ${ATLAS.cols}.0, (${ATLAS.rows - 1}.0 - floor(aCell / ${ATLAS.cols}.0) + uv.y) / ${ATLAS.rows}.0);`;
    faceMat.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aCell;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\n${uvFix}\n#ifdef USE_MAP\nvMapUv = aUv;\n#endif\n#ifdef USE_BUMPMAP\nvBumpMapUv = aUv;\n#endif`);
    };
    this.face = new THREE.InstancedMesh(face, faceMat, CAP);
    this.face.receiveShadow = true;
    this.face.frustumCulled = false;

    // Seçim/üzərinə gəlmə parıltısı (ayrıca kiçik nüsxə)
    scene.add(this.body, this.face);

    this.items = new Map(); // key -> item
    this.free = []; for (let i = CAP - 1; i >= 0; i--) this.free.push(i);
    this.indexKey = new Array(CAP).fill(null);
    this.m = new THREE.Matrix4(); this.s = new THREE.Vector3(); this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this.white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < CAP; i++) {
      this.body.setMatrixAt(i, this.zero); this.face.setMatrixAt(i, this.zero);
      this.body.setColorAt(i, this.white); this.face.setColorAt(i, this.white);
    }
    this.seen = new Set();
  }

  begin() { this.seen.clear(); }

  // Hədəf vəziyyəti təyin et. opts: {pos, quat, cell, scale, from:{pos,quat}, delay, follow, dur}
  set(key, o) {
    this.seen.add(key);
    let it = this.items.get(key);
    if (!it) {
      const idx = this.free.pop();
      if (idx == null) return;
      it = {
        key, idx, cell: o.cell,
        p: (o.from ? o.from.pos : o.pos).clone(), q: (o.from ? o.from.quat || o.quat : o.quat).clone(),
        sc: o.scale || 1, tp: o.pos.clone(), tq: o.quat.clone(), tsc: o.scale || 1,
        sp: null, sq: null, ss: 1, t: 1, dur: 0.5, delay: o.delay || 0, follow: false
      };
      this.items.set(key, it); this.indexKey[idx] = key;
      if (o.from) this.startTween(it, o.dur || 0.55);
    }
    it.cell = o.cell;
    it.follow = !!o.follow;
    it.tint = o.tint || null;
    const moved = it.tp.distanceToSquared(o.pos) > 1e-5 || Math.abs(it.tq.dot(o.quat)) < 0.99999 || Math.abs(it.tsc - (o.scale || 1)) > 1e-3;
    it.tp.copy(o.pos); it.tq.copy(o.quat); it.tsc = o.scale || 1;
    if (moved && !it.follow) { if (o.delay) it.delay = o.delay; this.startTween(it, o.dur || 0.45); }
  }

  startTween(it, dur) {
    it.sp = it.p.clone(); it.sq = it.q.clone(); it.ss = it.sc;
    it.t = 0; it.dur = dur;
    it.arc = Math.min(2.2, 0.25 + it.sp.distanceTo(it.tp) * 0.12);
  }

  // Görünməyən daşları sil
  commit() {
    for (const [key, it] of this.items) if (!this.seen.has(key)) {
      this.body.setMatrixAt(it.idx, this.zero); this.face.setMatrixAt(it.idx, this.zero);
      this.indexKey[it.idx] = null; this.free.push(it.idx); this.items.delete(key);
    }
  }

  get(key) { return this.items.get(key); }

  update(dt) {
    const m = this.m, s = this.s;
    let busy = false;
    for (const it of this.items.values()) {
      if (it.delay > 0) { it.delay -= dt; busy = true; }
      else if (it.follow) {
        const k = 1 - Math.exp(-dt * 22);
        it.p.lerp(it.tp, k); it.q.slerp(it.tq, k); it.sc += (it.tsc - it.sc) * k;
      } else if (it.t < 1) {
        busy = true;
        it.t = Math.min(1, it.t + dt / it.dur);
        const e = easeOutBack(it.t), e2 = easeInOut(it.t);
        it.p.lerpVectors(it.sp, it.tp, e);
        it.p.y += Math.sin(Math.PI * Math.min(1, it.t * 1.05)) * it.arc;
        it.q.slerpQuaternions(it.sq, it.tq, e2);
        it.sc = it.ss + (it.tsc - it.ss) * e2;
      }
      s.set(it.sc, it.sc, it.sc);
      m.compose(it.p, it.q, s);
      this.body.setMatrixAt(it.idx, m);
      this.face.setMatrixAt(it.idx, m);
      this.cellAttr.array[it.idx] = it.cell;
      this.body.setColorAt(it.idx, it.tint || this.white);
      this.face.setColorAt(it.idx, it.tint || this.white);
    }
    this.body.instanceColor.needsUpdate = true;
    this.face.instanceColor.needsUpdate = true;
    this.body.instanceMatrix.needsUpdate = true;
    this.face.instanceMatrix.needsUpdate = true;
    this.cellAttr.needsUpdate = true;
    return busy;
  }

  pick(raycaster) {
    this.body.computeBoundingSphere(); // daşlar hərəkət edir — sərhədi yenilə
    const hit = raycaster.intersectObject(this.body, false)[0];
    return hit && hit.instanceId != null ? this.indexKey[hit.instanceId] : null;
  }
}
