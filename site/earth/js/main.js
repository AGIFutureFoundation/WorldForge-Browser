// WorldForge Earth: one world page. ?world=<slug>  [&t=<hour>] [&hd=0] [&tour=1] [&ps2=1]
import * as THREE from 'three';
import { makeStage, makeGround, drapeImagery, makeBuildings, clock, uniforms } from './core.js';
import { makeVegetation, loadHeroFoliage } from './nature.js';
import { makeWater } from './water.js';
import { makeCards, makeAvatars, makeQuestRings } from './play.js';
import { makeFleet } from './robots.js';
import { annotateTrades, makeTradeRobots } from './company-robots.js';
import { makeSkyFX, weatherPanel } from './fx.js';
import { makeGame } from './game.js';
import { wireHud } from './hud.js';
import { ps2ify } from './ps2.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { initTraining, SCENARIOS } from './training-sim.js';
import { wireMotionCorpus } from './motion.js';

const q = new URLSearchParams(location.search);
const slug = q.get('world') || 'climate-dao';
const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; };
const get = (u) => fetch(u).then(r => { if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); });
const opt = (u) => get(u).catch(() => null);
window.__wf = { ready: false, slug };
const DIRS = { N: [0, 1], NE: [-0.7, 0.7], E: [-1, 0], SE: [-0.7, -0.7], S: [0, -1], SW: [0.7, -0.7], W: [1, 0], NW: [0.7, 0.7] };

(async () => {
  status('Loading the real ground...');
  const [geo, cardsDoc, world, trades, robots, programs, lines, course, index] = await Promise.all([
    get(`data/${slug}.geo.json`), opt(`../worldforge/out/${slug}/cards.json`), opt(`team/world/${slug}.json`),
    opt(`team/trades/${slug}.json`), opt(`team/robots/${slug}.json`), opt(`team/programs/${slug}.json`),
    opt('team/dialogue.json'), opt('team/courses.json'), opt('worlds.json')]);
  const meta = (index?.worlds || []).find(w => w.slug === slug) || { name: slug };
  document.title = `${meta.name} - ${geo?.place || slug} | WorldForge Earth`;
  $('title').textContent = meta.name; $('place').textContent = `${geo?.place || 'Real Earth location'} · ${geo?.lat?.toFixed(4) || '0'}, ${geo?.lon?.toFixed(4) || '0'}`;
  { // RP1 space connection: the enter.rp1.com anchor for this world's real-Earth place + its Fly.io-hosted resources
    const rp1El = $('rp1'); if (rp1El) {
      const API = 'https://worldforge-api.fly.dev';
      const lat = geo?.lat, lon = geo?.lon, mounted = !!cardsDoc?.cards;
      const enter = (lat != null && lon != null) ? `https://enter.rp1.com?start_cid=553&lat=${lat}&lon=${lon}&rad=6371000` : null;
      const a = (h, t) => `<a href="${h}" target="_blank" rel="noopener">${t}</a>`;
      rp1El.innerHTML = 'RP1 space: '
        + (enter ? `${a(enter, 'enter.rp1.com')} · ` : 'no anchor · ')
        + a(`${API}/v2/rp1/worlds/${slug}`, 'Fly API')
        + (mounted ? ` · ${a(`${API}/v2/sneeze/plans/${slug}`, 'Sneeze plan')} · ${a(`${API}/v2/worlds/${slug}/preview.glb`, 'GLB')}` : ' · Sneeze plan pending');
    }
  }

  const S = makeStage($('c'));
  // Post-processing (no-limits pass, 2026-11-28): EffectComposer + subtle UnrealBloom + OutputPass.
  // Falls back to the plain renderer if the composer cannot be created.
  let composer = null;
  if (new URLSearchParams(location.search).get('fx') !== '0') {
    try {
      composer = new EffectComposer(S.renderer);
      composer.setPixelRatio(S.renderer.getPixelRatio());
      composer.addPass(new RenderPass(S.scene, S.camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.32, 0.55, 0.82));
      composer.addPass(new OutputPass());
      addEventListener('resize', () => composer.setSize($('c').clientWidth, $('c').clientHeight));
    } catch (e) { console.warn('post-processing unavailable, plain renderer', e); composer = null; }
  }
  const ground = makeGround(geo); S.scene.add(ground.mesh, ground.skirt);
  S.setSun(+(q.get('t') || 10.5));
  const wind = DIRS[world?.wind?.prevailing_from] || [0.8, 0.4], ws = Math.min(world?.wind?.mean_mps ?? 4, 12) / 4;
  uniforms.uWind.value.set(wind[0] * ws, wind[1] * ws);

  status('Streaming satellite imagery...');
  const img = await drapeImagery(geo, ground, p => status(`Streaming satellite imagery... ${(p * 100) | 0}%`));
  const b = makeBuildings(geo, ground); if (b) S.scene.add(b);
  const veg = makeVegetation(geo, ground, world?.biome || meta?.biome || 'urban-park'); S.scene.add(veg);
  const water = makeWater(geo, ground, S.sun.position.clone().normalize(), world?.water?.flow_mps ?? 0.4); S.scene.add(water);
  const cards = makeCards(cardsDoc?.cards || [], ground); S.scene.add(cards);
  const zones = cards.userData.zones || [];
  const avatars = makeAvatars(lines?.[slug], zones, ground); S.scene.add(avatars);
  const rings = makeQuestRings(zones, ground, world?.quests || []); S.scene.add(rings);
  const fleet = makeFleet(robots?.tasks || [], zones, ground, { slug, place: geo?.place || slug }); S.scene.add(fleet);
  const tradeUse = await annotateTrades(trades);   // company robot per union trade scenario
  const tradeBots = makeTradeRobots(tradeUse, zones, ground); S.scene.add(tradeBots);

  // ---- living sky + weather (wind gusts drive the shared foliage field), weather HUD
  const fx = makeSkyFX({ S, world, baseWind: [wind[0] * ws || 0.8, wind[1] * ws || 0.3],
    initial: q.get('weather') || 'clear' });
  S.scene.add(fx.group); weatherPanel(fx);
  // ---- game layer: NPC agents + district pavilions + Steward Seals + learning board
  const game = makeGame({ S, ground, world, slug, quests: world?.quests || [] });
  S.scene.add(game.group); window.__wfTalkers = game.talkers;
  if (q.get('hd') !== '0') loadHeroFoliage(S.scene, ground).then(() => ps2ify(S.scene)); // HD hero foliage by default (?hd=0 opts out); ps2ify re-runs only in era mode

  const counts = { ...veg.userData.counts, buildings: geo?.features?.building?.length || 0, ...water.userData.counts,
    robots: fleet.userData.episodes.length, zones: zones.length, imageryZoom: img?.zoom || 0 };
  let flyT = null;
  const fly = (p, dist = 40) => { flyT = { from: S.camera.position.clone(), to: p.clone().add(new THREE.Vector3(dist, dist * 0.6, dist)), look: p.clone(), t: 0 }; };
  wireHud({ slug, geo, img, world, trades, programs, course: course?.[slug], counts, S, avatars, fleet, fly });

  // Load agent network and x402 info
  const agentNet = await opt('../earth/agent_network.json');
  const worldAgents = agentNet?.worlds?.[slug];
  if (worldAgents && $('agents')) {
    const agentList = worldAgents.agents || [];
    $('agents').innerHTML = agentList.map(a => 
      `<div style="margin:4px 0;padding:4px;background:rgba(255,255,255,.04);border-radius:4px">
        <b style="color:#34d399">${a.robot_type}</b> · ${a.task.replace('-',' ')}<br>
        <span style="font-size:.7rem">$${a.price_per_hour_usd}/hr · ${a.sensors?.slice(0,3).join(', ') || 'sensors'}</span>
      </div>`
    ).join('') || '<span class="muted">No active agents</span>';
  }
  if (worldAgents && $('x402')) {
    $('x402').innerHTML = `
      <div style="margin:4px 0">
        <a href="${worldAgents.x402_catalog}" target="_blank" style="font-size:.75rem;color:#60a5fa">📊 Browse Catalog</a><br>
        <span style="font-size:.7rem;color:#9ca3af">Base network · USDC payments · $0.01/episode</span>
      </div>`;
  }

  // Initialize training simulation
  const training = initTraining();
  wireMotionCorpus({ slug, fleet, training });   // "Movement corpus" button: robot + human episodes, one JSONL
  const sector = meta?.trades?.sector || 'General';
  const scenarios = SCENARIOS[sector] || SCENARIOS['General'];
  window.__wf.trainingScenarios = scenarios;
  
  // Add training button to HUD
  const gamePanel = $('game');
  if (gamePanel) {
    const trainBtn = document.createElement('button');
    trainBtn.textContent = 'Training';
    trainBtn.onclick = () => {
      const panel = $('training-panel');
      if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    };
    gamePanel.appendChild(trainBtn);
  }

  const tour = q.get('tour') === '1';
  const ps2 = ps2ify(S.scene);   // PS2 pass: vertex-lit look + texture budget + CRT overlay (era mode only, ?ps2=1)
  const stops = zones.length ? [new THREE.Vector3(0, 0, 0), ...zones.map(z => new THREE.Vector3(z.x, ground.height(z.x, z.z), z.z))] : [new THREE.Vector3(0, 0, 0)];
  let tourI = 0, tourClock = 0;
  if (tour) fly(stops[0], 140);
  S.renderer.setAnimationLoop(() => {
    const raw = clock.getDelta(), dt = Math.min(raw, 0.05), time = clock.elapsedTime; uniforms.uTime.value = time;
    // robots run on real time (capped, sub-stepped) so slow GPUs still produce training episodes at the same rate
    for (let left = Math.min(raw, 0.5); left > 1e-4; left -= 0.05) fleet.userData.tick(Math.min(left, 0.05));
    tradeBots.userData.tick(dt);
    avatars.userData.tick(dt, time); rings.userData.tick(time, S.camera.position);
    fx.tick(dt, time); game.group.userData.tick && game.group.userData.tick(time);
    if (flyT) { flyT.t = Math.min(flyT.t + dt / 2.5, 1); const e = flyT.t * flyT.t * (3 - 2 * flyT.t);
      S.camera.position.lerpVectors(flyT.from, flyT.to, e); S.controls.target.lerp(flyT.look, e * 0.25 + 0.05); if (flyT.t >= 1) flyT = null; }
    if (tour && !flyT && (tourClock += dt) > 2.5) { tourClock = 0; tourI = (tourI + 1) % stops.length; fly(stops[tourI], tourI === 0 ? 140 : 34); }
    S.controls.update(); if (composer) composer.render(); else S.renderer.render(S.scene, S.camera);
  });
  $('status').hidden = true;
  window.__wf = { ready: true, slug, counts, ps2, trainingScenarios: scenarios, records: () => fleet.userData.records.length, fly, stops, training,
    focusTradeRobot: (i = 0) => { const o = tradeBots.userData.live[i]; if (o) { fly(o.position, 7); S.controls.target.copy(o.position); } return !!o; },
    companyRobots: () => ({ fleet: fleet.userData.episodes.filter(e => e.company).map(e => ({ task: e.task.id, robot: e.company, stands_in_for: e.vendor })), trade: tradeBots.userData.stats() }),
    debug: () => fleet.userData.episodes.map(e => ({ id: e.task.id, cls: e.t.cls, state: e.state, t0: +e.t0.toFixed(1), dist: +e.dist.toFixed(1),
      at: [+e.o.position.x.toFixed(1), +e.o.position.z.toFixed(1)], goal: [+e.goal.x.toFixed(1), +e.goal.y.toFixed(1)] })) };
})().catch(e => { status('Could not load this world: ' + e.message); window.__wf = { ready: false, error: String(e) }; });
