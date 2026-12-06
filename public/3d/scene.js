// 3D dünya: masa, ıstakalar, otaq, işıq, post-processing, keyfiyyət presetləri.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { VignetteShader } from 'three/addons/shaders/VignetteShader.js';
import { feltTextures, woodTextures, brickTexture, floorTexture, buildAtlas } from './textures.js';
import { TileSystem, TILE } from './tiles.js';

// Yüklənmə addımları arasında ekranı yenilə (gizli vərəqdə rAF dayanır — taymer ehtiyatı)
const tick = () => new Promise(r => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 60); });

// ---- Yerləşmə: hər oyunçunun öz koordinat sistemi (rel 0 = mən, 1 = sağ, 2 = qarşı, 3 = sol) ----
export const SEAT_ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const seatQ = SEAT_ANGLE.map(a => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a));
export function toWorld(rel, x, y, z) { return new THREE.Vector3(x, y, z).applyQuaternion(seatQ[rel]); }
export function seatQuat(rel) { return seatQ[rel].clone(); }

const TILT = THREE.MathUtils.degToRad(72);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const qStand = new THREE.Quaternion().setFromAxisAngle(X_AXIS, TILT);
const qDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
export const RACK = { L: 17.8, slots: 16, gap: 1.06 };

// Öz ıstakamdakı daşların maililiyi kameraya uyğunlaşır (yuxarıdan baxanda daha çox arxaya yatır)
let myTilt = TILT;
const qMine = new THREE.Quaternion().setFromAxisAngle(X_AXIS, TILT);
export function setMyTilt(rad) { myTilt = rad; qMine.setFromAxisAngle(X_AXIS, rad); }

// Istakadakı yuva: 0-15 yuxarı cərgə, 16-31 aşağı cərgə
export function rackSlot(rel, slot, lift = 0) {
  const row = slot < RACK.slots ? 0 : 1, i = slot % RACK.slots;
  const th = rel === 0 ? myTilt : TILT;
  const x = (i - (RACK.slots - 1) / 2) * RACK.gap;
  const shelf = row === 0 ? 1.33 : 0.28;
  const y = shelf + TILE.H / 2 * Math.sin(th) + TILE.D / 2 * Math.cos(th) + 0.02 + lift;
  const z = (row === 0 ? 10.45 : 11.5) + (Math.cos(th) - Math.cos(TILT)) * TILE.H / 2 + lift * 0.35;
  return { pos: toWorld(rel, x, y, z), quat: seatQ[rel].clone().multiply(rel === 0 ? qMine : qStand) };
}
// Yerə üzü yuxarı (mənə tərəf oxunaqlı)
export function flat(pos, yawRel = 0) { return { pos, quat: seatQ[yawRel].clone() }; }
export function flatDown(pos) { return { pos, quat: qDown.clone() }; }
export const DISCARD_LOCAL = new THREE.Vector3(8.7, 0, 7.9);
export function discardPos(rel, k = 0) { return toWorld(rel, DISCARD_LOCAL.x, TILE.D / 2 + k * TILE.D, DISCARD_LOCAL.z); }

// ---- Keyfiyyət presetləri ----
export const QUALITY = {
  low: { label: 'Aşağı', pr: 1, shadow: 0, post: false },
  medium: { label: 'Orta', pr: 1.5, shadow: 1024, post: true, msaa: 0, smaa: true, bloom: false, ao: false, dof: false },
  high: { label: 'Yüksək', pr: 2, shadow: 2048, post: true, msaa: 4, smaa: true, bloom: true, ao: true, dof: false },
  ultra: { label: 'Ultra', pr: 2, shadow: 4096, post: true, msaa: 4, smaa: true, bloom: true, ao: true, dof: true }
};
export function autoQuality() {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900);
  const mem = navigator.deviceMemory || 8;
  if (mem <= 2) return 'low';
  if (mobile) return mem <= 4 ? 'low' : 'medium';
  return 'high';
}

export async function createWorld(canvas, onProgress = () => {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a120d);
  scene.fog = new THREE.Fog(0x1a120d, 60, 140);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 300);
  onProgress(0.1, 'İşıqlandırma hazırlanır');
  await tick();

  // HDRI əvəzi: otaq mühiti (PBR əksləri üçün)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const hemi = new THREE.HemisphereLight(0xffe8c8, 0x20140c, 0.35);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.7);
  sun.position.set(7, 30, 10);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 10, far: 60 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  onProgress(0.25, 'Masa qurulur');
  await tick();

  // ---- Masa ----
  const felt = feltTextures(512);
  const wood = woodTextures(512);
  const feltMat = new THREE.MeshPhysicalMaterial({ map: felt.map, normalMap: felt.normal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.95, sheen: 1, sheenColor: new THREE.Color(0x4fae7c), sheenRoughness: 0.6 });
  const woodMat = new THREE.MeshPhysicalMaterial({ map: wood.map, normalMap: wood.normal, roughnessMap: wood.rough, roughness: 0.55, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  const darkWood = woodMat.clone(); darkWood.color = new THREE.Color(0.55, 0.5, 0.48);

  const table = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(30, 0.6, 30), feltMat);
  top.position.y = -0.3; top.receiveShadow = true; table.add(top);
  // Çərçivə
  const rimGeo = new THREE.BoxGeometry(33.4, 1.1, 1.7);
  for (let k = 0; k < 4; k++) {
    const rim = new THREE.Mesh(rimGeo, woodMat);
    const a = k * Math.PI / 2;
    rim.position.set(Math.sin(a) * 15.85, 0.0, Math.cos(a) * 15.85);
    rim.rotation.y = a;
    rim.castShadow = rim.receiveShadow = true;
    table.add(rim);
  }
  const apron = new THREE.Mesh(new THREE.BoxGeometry(33, 1.6, 33), darkWood);
  apron.position.y = -1.4; apron.receiveShadow = true; table.add(apron);
  for (const [x, z] of [[-14, -14], [14, -14], [-14, 14], [14, 14]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6, 9, 1.6), darkWood);
    leg.position.set(x, -6.6, z); leg.castShadow = true; table.add(leg);
  }
  scene.add(table);

  // ---- Istakalar ----
  const rackMat = woodMat.clone(); rackMat.color = new THREE.Color(1.05, 0.88, 0.7);
  const turnStrips = [], rackGroups = [];
  for (let rel = 0; rel < 4; rel++) {
    const g = new THREE.Group(); rackGroups.push(g);
    const part = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rackMat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); };
    part(RACK.L, 0.28, 2.9, 0, 0.14, 11.2);     // alt taxta
    part(RACK.L, 1.05, 1.15, 0, 0.8, 10.35);    // yuxarı pillə
    part(RACK.L, 0.7, 0.25, 0, 1.68, 9.92);     // arxa dayaq
    part(RACK.L, 0.22, 0.18, 0, 0.39, 12.55);   // ön dodaq
    part(0.3, 1.9, 2.9, -RACK.L / 2, 0.95, 11.1); // yan qapaqlar
    part(0.3, 1.9, 2.9, RACK.L / 2, 0.95, 11.1);
    // Növbə göstəricisi: ön tərəfdə işıq zolağı
    const strip = new THREE.Mesh(new THREE.BoxGeometry(RACK.L - 1, 0.08, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffb300, emissiveIntensity: 0 }));
    strip.position.set(0, 0.32, 12.75); g.add(strip); turnStrips.push(strip);
    g.quaternion.copy(seatQ[rel]);
    scene.add(g);
  }

  // Yığın və atılan daşlar üçün yer işarələri (yumşaq halqa)
  const hintMat = new THREE.MeshBasicMaterial({ color: 0xffc640, transparent: true, opacity: 0, depthWrite: false });
  const hints = {}, frames = [];
  const mkHint = (name, w, d) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), hintMat.clone());
    m.rotation.x = -Math.PI / 2; m.position.y = 0.02; scene.add(m); hints[name] = m; return m;
  };
  mkHint('pile', 5.2, 5.4).position.set(-1.6, 0.02, 0);
  for (let rel = 0; rel < 4; rel++) {
    const h = mkHint('d' + rel, 1.9, 2.3);
    h.position.copy(toWorld(rel, DISCARD_LOCAL.x, 0.02, DISCARD_LOCAL.z));
    h.quaternion.multiplyQuaternions(seatQ[rel], new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
    // atılan daş yeri üçün incə çərçivə
    const fr = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.25, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12 }));
    fr.scale.set(0.85, 1.05, 1); fr.position.copy(h.position).setY(0.015); fr.quaternion.copy(h.quaternion); scene.add(fr); frames.push(fr);
  }

  onProgress(0.45, 'Kafe fonu qurulur');
  await tick();

  // ---- Otaq (loft / kafe) ----
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -11; floor.receiveShadow = true; scene.add(floor);
  const brick = brickTexture();
  const wallMat = new THREE.MeshStandardMaterial({ map: brick, roughness: 0.9, color: 0x9a8070 });
  for (const [x, z, ry] of [[0, -55, 0], [-60, 0, Math.PI / 2], [60, 0, -Math.PI / 2], [0, 60, Math.PI]]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(140, 70), wallMat);
    w.position.set(x, 24, z); w.rotation.y = ry; scene.add(w);
  }
  // Rəflər, divan siluetləri
  const furnMat = new THREE.MeshStandardMaterial({ color: 0x2b1d15, roughness: 0.8 });
  for (const [x, y, z, w, h, d] of [[-30, -2, -50, 20, 18, 3], [28, -5, -50, 24, 12, 5], [-50, -6, -10, 4, 10, 30], [50, -6, 10, 4, 10, 30]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), furnMat); m.position.set(x, y, z); scene.add(m);
  }
  // Asma lampalar (bloom ilə parıldayır) və isti zəncir işıqları
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffb15a, emissiveIntensity: 6 });
  const bulbGeo = new THREE.SphereGeometry(0.35, 12, 8);
  const strand = new THREE.InstancedMesh(bulbGeo, bulbMat, 90);
  let bi = 0;
  const mm = new THREE.Matrix4();
  for (let i = 0; i < 30; i++) { mm.makeTranslation(-48 + i * 3.3, 26 + Math.sin(i * 0.7) * 1.8, -52); strand.setMatrixAt(bi++, mm); }
  for (let i = 0; i < 30; i++) { mm.makeTranslation(-57, 25 + Math.sin(i * 0.6) * 1.6, -45 + i * 3.2); strand.setMatrixAt(bi++, mm); }
  for (let i = 0; i < 30; i++) { mm.makeTranslation(57, 25 + Math.sin(i * 0.8) * 1.6, -45 + i * 3.2); strand.setMatrixAt(bi++, mm); }
  scene.add(strand);
  const shadeMat = new THREE.MeshStandardMaterial({ color: 0x1f2a24, metalness: 0.6, roughness: 0.35, side: THREE.DoubleSide });
  for (const [x, z] of [[-26, -30], [26, -30], [0, -42]]) {
    const shade = new THREE.Mesh(new THREE.ConeGeometry(3, 2.4, 24, 1, true), shadeMat); shade.position.set(x, 30, z); scene.add(shade);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.8, 16, 12), bulbMat); b.position.set(x, 29, z); scene.add(b);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 20), furnMat); cord.position.set(x, 41, z); scene.add(cord);
    const pl = new THREE.PointLight(0xffa860, 60, 45, 2); pl.position.set(x, 27, z); scene.add(pl);
  }
  // Pəncərə işığı
  const win = new THREE.Mesh(new THREE.PlaneGeometry(26, 20), new THREE.MeshBasicMaterial({ color: 0x7fa6c9 }));
  win.position.set(-59.8, 20, 18); win.rotation.y = Math.PI / 2; scene.add(win);

  onProgress(0.65, 'Daşlar hazırlanır');
  await tick();
  const atlas = buildAtlas();
  renderer.initTexture(atlas);
  const tiles = new TileSystem(scene, atlas);

  // ---- Kamera və idarəetmə ----
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.target.set(0, 0, 4.2);
  controls.minPolarAngle = THREE.MathUtils.degToRad(12);
  controls.maxPolarAngle = THREE.MathUtils.degToRad(58);
  controls.minAzimuthAngle = -0.7; controls.maxAzimuthAngle = 0.7;
  controls.rotateSpeed = 0.6; controls.zoomSpeed = 0.8;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

  let baseDist = 30, bottomInset = 0;
  const POLAR = THREE.MathUtils.degToRad(40); // yuxarıdan 50° maillik
  function fitCamera(reset) {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    const aspect = w / h; // setViewOffset camera.aspect-i dəyişir, ona görə ayrıca saxla
    camera.aspect = aspect;
    const fov = aspect < 1 ? 50 : 40;
    // Aşağıdakı düymə paneli ıstakanı örtməsin: görüntünü yuxarı sürüşdür (böyütmədən)
    const s = Math.round(bottomInset * (aspect > 1.8 ? 0.95 : 0.75));
    if (s > 0) {
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (h + 2 * s) / h));
      camera.setViewOffset(w, h + 2 * s, 0, 2 * s, w, h);
    } else { camera.fov = fov; camera.clearViewOffset(); }
    camera.updateProjectionMatrix();
    const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect);
    // Istaka (≈20 vahid) ekrana sığmalıdır.
    // Enli və alçaq ekran (telefon üfüqi): bir az yuxarıdan və uzaqdan bax ki, bütün masa sığsın
    const wide = aspect > 1.8;
    baseDist = Math.max(aspect < 1 ? 22 : 25, 10.6 / Math.tan(hHalf) + 4) * (wide ? 1.12 : 1);
    controls.minDistance = baseDist * 0.55; controls.maxDistance = baseDist * 1.5;
    if (reset) {
      const portrait = aspect < 0.8;
      controls.target.set(0, 0, wide ? 2.6 : portrait ? -2.2 : 4.2);
      const polar = wide ? 30 : portrait ? 16 : 40;
      setMyTilt(THREE.MathUtils.degToRad(Math.min(72, polar + 24)));
      const sp = new THREE.Spherical(baseDist, THREE.MathUtils.degToRad(polar), 0);
      camera.position.setFromSpherical(sp).add(controls.target);
      controls.update();
      if (hooks.onFit) hooks.onFit();
    }
  }
  const hooks = { onFit: null };

  // ---- Post-processing ----
  let composer = null, q = null, qName = null, bokeh = null;
  function buildPost() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    if (composer) { composer.dispose(); composer = null; }
    bokeh = null;
    if (!q.post) return;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: q.msaa || 0 });
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    composer.addPass(new RenderPass(scene, camera));
    if (q.ao) {
      const ao = new GTAOPass(scene, camera, w, h);
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1, thickness: 1.2, scale: 1.1 });
      ao.blendIntensity = 0.85;
      composer.addPass(ao);
    }
    if (q.dof) {
      bokeh = new BokehPass(scene, camera, { focus: 24, aperture: 0.00016, maxblur: 0.008 });
      composer.addPass(bokeh);
    }
    // Bloom yalnız lampalara (daşlara parıltı salıb kontrastı azaltmasın)
    if (q.bloom) composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.28, 0.5, 2.5));
    composer.addPass(new OutputPass());
    const vig = new ShaderPass(VignetteShader);
    vig.uniforms.offset.value = 0.95; vig.uniforms.darkness.value = 1.15;
    composer.addPass(vig);
    if (q.smaa) composer.addPass(new SMAAPass(w * renderer.getPixelRatio(), h * renderer.getPixelRatio()));
  }

  function setQuality(name) {
    qName = name; q = QUALITY[name];
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pr, 2));
    sun.castShadow = q.shadow > 0;
    tiles.body.castShadow = q.shadow > 0;
    if (q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    renderer.shadowMap.needsUpdate = true;
    resize();
  }

  function resize() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    fitCamera(false);
    buildPost();
  }

  // FPS izləyicisi: avtomatik rejimdə zəif cihazda keyfiyyəti endir
  const fps = { acc: 0, n: 0, slow: 0, auto: true, onDrop: null };
  const order = ['low', 'medium', 'high', 'ultra'];
  function watchFps(dt) {
    if (!fps.auto) return;
    fps.acc += dt; fps.n++;
    if (fps.acc >= 2) {
      const f = fps.n / fps.acc; fps.acc = 0; fps.n = 0;
      fps.slow = f < 42 ? fps.slow + 1 : 0;
      const i = order.indexOf(qName);
      if (fps.slow >= 2 && i > 0) { fps.slow = 0; setQuality(order[i - 1]); fps.onDrop && fps.onDrop(order[i - 1]); }
    }
  }

  function render(dt) {
    controls.update();
    if (bokeh) bokeh.uniforms.focus.value = camera.position.distanceTo(controls.target) - 4;
    watchFps(dt);
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  }

  function setTurn(rel) {
    turnStrips.forEach((s, i) => (s.material.emissiveIntensity = i === rel ? 3.5 : 0));
  }
  // 1v1: yalnız iştirak edən yerlərin ıstakası görünsün
  function setSeats(rels) { rackGroups.forEach((g, i) => (g.visible = frames[i].visible = rels.includes(i))); }
  function setHint(name, on, t = 0) {
    const h = hints[name]; if (!h) return;
    h.material.opacity = on ? 0.18 + 0.12 * Math.sin(t * 4) : 0;
  }

  onProgress(0.85, 'Effektlər');
  await tick();
  setQuality(autoQuality());
  fitCamera(true);

  let firstInset = true;
  function setBottomInset(px) {
    if (Math.abs(px - bottomInset) > 2) { bottomInset = px; fitCamera(firstInset); firstInset = false; }
  }

  return { renderer, scene, camera, controls, tiles, render, resize, setQuality, fitCamera, setTurn, setHint, setSeats, setBottomInset, fps, hooks, getQuality: () => qName };
}
