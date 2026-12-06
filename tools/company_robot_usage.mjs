#!/usr/bin/env node
// Which WorldForge robot tasks and union trade scenarios run on a BuilderSpace company robot model.
// Reads site/earth/models/robots/manifest.json (stand_in_for, trade_robot) and the team data, writes
// site/earth/models/robots/usage.json and checks every GLB the manifest names exists with its sha256.
//   node tools/company_robot_usage.mjs        exit 1 on a missing/changed GLB or an unknown robot id
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const EARTH = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'earth');
const M = join(EARTH, 'models', 'robots');
const man = JSON.parse(readFileSync(join(M, 'manifest.json'), 'utf8'));
let bad = 0;
for (const [id, r] of Object.entries(man.robots)) {
  const f = join(M, r.glb);
  if (!existsSync(f)) { bad++; console.log('FAIL missing', r.glb); continue; }
  const h = createHash('sha256').update(readFileSync(f)).digest('hex');
  if (h !== r.glb_sha256) { bad++; console.log('FAIL sha256', r.glb); }
  if (!existsSync(join(M, r.demo))) { bad++; console.log('FAIL missing', r.demo); }
}
for (const id of [...Object.values(man.stand_in_for), ...Object.values(man.trade_robot)])
  if (!man.robots[id]) { bad++; console.log('FAIL unknown robot id', id); }
const read = d => readdirSync(join(EARTH, 'team', d)).filter(f => f.endsWith('.json')).sort()
  .map(f => [f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(EARTH, 'team', d, f), 'utf8'))]);
const per = Object.fromEntries(Object.keys(man.robots).map(id => [id, { tasks: 0, scenarios: 0, worlds: new Set(), trades: new Set(), stands_in_for: new Set() }]));
let tasks = 0, tasksCo = 0, scen = 0, scenCo = 0; const vendorKept = {};
for (const [slug, d] of read('robots')) for (const t of d.tasks || []) {
  tasks++; const id = man.stand_in_for[t.robot];
  if (!id) { vendorKept[t.robot] = (vendorKept[t.robot] || 0) + 1; continue; }
  tasksCo++; per[id].tasks++; per[id].worlds.add(slug); per[id].stands_in_for.add(t.robot);
}
const tradesUnmatched = {};
for (const [slug, d] of read('trades')) for (const s of d.scenarios || []) {
  scen++; const id = man.trade_robot[s.trade];
  if (!id) { tradesUnmatched[s.trade] = (tradesUnmatched[s.trade] || 0) + 1; continue; }
  scenCo++; per[id].scenarios++; per[id].worlds.add(slug); per[id].trades.add(s.trade);
}
const out = { schema: 'worldforge-earth/company-robot-usage/1', generated_by: 'tools/company_robot_usage.mjs',
  robot_tasks: { total: tasks, on_company_robot: tasksCo, vendor_kept: vendorKept },
  trade_scenarios: { total: scen, with_company_robot: scenCo, trades_without_robot: tradesUnmatched },
  robots: Object.fromEntries(Object.entries(per).map(([id, p]) => [id, { name: man.robots[id].name, robot_tasks: p.tasks,
    trade_scenarios: p.scenarios, worlds: p.worlds.size, trades: [...p.trades].sort(), stands_in_for: [...p.stands_in_for].sort() }])) };
writeFileSync(join(M, 'usage.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`robot tasks on company robots: ${tasksCo}/${tasks}; trade scenarios with a company robot: ${scenCo}/${scen}`);
for (const [id, r] of Object.entries(out.robots)) console.log(`  ${r.name.padEnd(26)} tasks ${String(r.robot_tasks).padStart(4)}  scenarios ${String(r.trade_scenarios).padStart(4)}  worlds ${r.worlds}`);
if (bad) { console.log(bad, 'failures'); process.exit(1); }
