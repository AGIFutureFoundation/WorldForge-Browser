// BuilderSpace Robotics company robots as articulated glTF models (models/robots/*.glb).
// Each GLB comes from the robot's MuJoCo model (us-robot-line sim/export_gltf.py): every hinge/slide
// joint is a node named J_<joint> whose userData holds {joint, type, axis, range, rest_*}, and the
// clip "demo" is a MuJoCo physics rollout (zero -> task pose -> zero, 8 s, 20 Hz).
// Vendor twins in the task data are swapped for the company robot of the same class (manifest
// stand_in_for); add ?twins=vendor to the URL to see the original vendor twins instead.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = new URL('../models/robots/', import.meta.url);
let manifestP = null;
const cache = new Map();

export const vendorMode = () => new URLSearchParams(location.search).get('twins') === 'vendor';

export function loadManifest() {
  if (!manifestP) manifestP = fetch(new URL('manifest.json', BASE)).then(r => r.ok ? r.json() : null).catch(() => null);
  return manifestP;
}

// company robot id that stands in for a vendor twin id (or null)
export async function standInFor(vendorId) {
  const m = await loadManifest(); if (!m || vendorMode()) return null;
  return m.stand_in_for[vendorId] || null;
}

export async function tradeRobot(trade) {
  const m = await loadManifest(); return m ? (m.trade_robot[trade] || null) : null;
}

function loadGLB(id, file) {
  if (!cache.has(id)) {
    cache.set(id, new Promise((res, rej) => new GLTFLoader().load(new URL(file, BASE).href, res, undefined, rej)));
  }
  return cache.get(id);
}

// -> THREE.Group with userData {spec, robotId, joints: {name: node}, mixer, clip, setJoint(name, q), jointState()}
export async function makeCompanyRobot(id, { scale = 1, play = true } = {}) {
  const m = await loadManifest(); const spec = m?.robots?.[id];
  if (!spec) throw new Error(`company robot ${id} not in manifest`);
  const gltf = await loadGLB(id, spec.glb);
  const model = gltf.scene.clone(true);
  const g = new THREE.Group(); g.name = `company-robot:${id}`; g.add(model); g.scale.setScalar(scale);
  const joints = {};
  model.traverse(o => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    if (o.userData && o.userData.joint) joints[o.userData.joint] = o;
  });
  const clip = gltf.animations.find(a => a.name === 'demo') || null;
  const mixer = new THREE.AnimationMixer(model);
  if (clip && play) mixer.clipAction(clip).play();
  const q0 = new THREE.Quaternion(), qa = new THREE.Quaternion(), ax = new THREE.Vector3();
  const setJoint = (name, q) => {   // pose one joint by its MJCF name (rad or m), limited to its range
    const n = joints[name]; if (!n) return false; const u = n.userData;
    if (u.range) q = Math.min(u.range[1], Math.max(u.range[0], q));
    ax.fromArray(u.axis);
    if (u.type === 'hinge') { q0.fromArray(u.rest_rotation); qa.setFromAxisAngle(ax, q); n.quaternion.copy(q0).multiply(qa); }
    else { q0.fromArray(u.rest_rotation); n.position.fromArray(u.rest_translation).add(ax.clone().multiplyScalar(q).applyQuaternion(q0)); }
    return true;
  };
  const rest = {}; for (const [k, n] of Object.entries(joints)) rest[k] = { p: n.position.clone(), q: n.quaternion.clone() };
  // current joint values recovered from the node transforms (what the trace records)
  const jointState = () => Object.fromEntries(Object.entries(joints).map(([k, n]) => {
    const u = n.userData;
    if (u.type === 'hinge') {   // q = rest^-1 * current is a pure rotation about the joint axis
      qa.copy(rest[k].q).invert().multiply(n.quaternion); ax.fromArray(u.axis);
      return [k, +(2 * Math.atan2(qa.x * ax.x + qa.y * ax.y + qa.z * ax.z, qa.w)).toFixed(3)];
    }
    const d = n.position.clone().sub(rest[k].p).applyQuaternion(rest[k].q.clone().invert());
    return [k, +d.dot(ax.fromArray(u.axis)).toFixed(4)];
  }));
  Object.assign(g.userData, { spec, robotId: id, company: true, joints, mixer, clip, setJoint, jointState });
  return g;
}

// A small floating name tag (canvas sprite) so a learner can tell which robot is which.
export function nameTag(text, color = '#ffd34d') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const x = c.getContext('2d'); x.fillStyle = 'rgba(14,18,24,.82)'; x.fillRect(0, 0, 512, 96);
  x.fillStyle = color; x.font = 'bold 38px system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 48);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(4, 0.75, 1); s.renderOrder = 10; return s;
}

// Union trade scenarios: tag each scenario with the company robot for its trade, and stand one of each
// matched robot in the world (looping its MuJoCo demo clip) at the scenario's zone, name tag overhead.
export async function annotateTrades(trades) {
  const m = await loadManifest(); if (!m || !trades?.scenarios) return [];
  const used = new Map();
  for (const s of trades.scenarios) {
    const id = m.trade_robot[s.trade]; if (!id) continue;
    const spec = m.robots[id];
    s.company_robot = { id, name: spec.name, description: spec.description, replaces: s.robot_assist || null };
    if (!used.has(id)) used.set(id, { id, spec, zone: s.zone, scenarios: [] });
    used.get(id).scenarios.push(s.id);
  }
  return [...used.values()];
}

export function makeTradeRobots(used, zones, ground) {
  const g = new THREE.Group(); g.name = 'company-trade-robots'; const live = [];
  const zoneAt = n => zones.find(z => z.name === n) || null;
  used.forEach((u, i) => {
    const z = zoneAt(u.zone), a = 0.7 + i * (2 * Math.PI / used.length), r = z ? 10 : 36;
    const x = (z ? z.x : 0) + Math.cos(a) * r, zz = (z ? z.z : 0) + Math.sin(a) * r;
    makeCompanyRobot(u.id, { scale: 1.6 }).then(o => {
      o.position.set(x, ground.height(x, zz) + 0.02, zz); o.rotation.y = -a;
      const tag = nameTag(`${u.spec.name} · ${u.scenarios.length} scenario${u.scenarios.length === 1 ? '' : 's'}`);
      tag.position.y = 5.5; o.add(tag); g.add(o); live.push(o);
    }).catch(err => console.warn('trade robot not loaded', u.id, err));
  });
  g.userData.tick = dt => live.forEach(o => o.userData.mixer.update(dt));
  g.userData.live = live;
  g.userData.stats = () => ({ placed: live.length, robots: live.map(o => ({ id: o.userData.robotId, at: [+o.position.x.toFixed(1), +o.position.z.toFixed(1)] })),
    used: used.map(u => ({ id: u.id, scenarios: u.scenarios.length })) });
  return g;
}
