import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const local = fileURLToPath(new URL('.', import.meta.url));
const engine = createRequire(import.meta.url)('./dashboard/farm.js');

function option(name: string, fallback: string): string {
  const flag = '--' + name;
  const args = process.argv.slice(2);
  const position = args.indexOf(flag);
  if (position >= 0) {
    const value = args[position + 1];
    if (!value || value.startsWith('--')) throw new Error(flag + ' requires a path');
    return value;
  }
  const assignment = args.find(argument => argument.startsWith(flag + '='));
  return assignment ? assignment.slice(flag.length + 1) : fallback;
}

function publishTree(directory: string, destination: string): number {
  mkdirSync(destination, { recursive: true });
  let bytes = 0;
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue;
    const source = join(directory, item.name);
    const target = join(destination, item.name);
    if (item.isDirectory()) bytes += publishTree(source, target);
    else if (item.isFile()) {
      copyFileSync(source, target);
      bytes += statSync(target).size;
    } else throw new Error('Unsupported artifact ' + source);
  }
  return bytes;
}

const input = resolve(option('input', '/input/snapshot.json'));
const inputFile = input.endsWith('.json') ? input : join(input, 'snapshot.json');
const out = resolve(option('output', process.env.MAKEFUN_OUTPUT_DIR || '/output'));
const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const { board, ledger, rows } = engine.buildRadar(snapshot);
const expected = engine.boardFacts(board, ledger, snapshot);
const { watched, accounted, rankOk } = expected;

if (!rankOk || watched !== snapshot.watchlist.length || accounted !== snapshot.protocols.length) {
  throw new Error('Board ranking, coverage or ledger assertion failed');
}
for (const { p, plan } of rows) {
  if ((plan.gross > 0 && !plan.route.source) || plan.lowNet > plan.net) {
    throw new Error(`Unsupported reward or inconsistent downside for ${p.slug}`);
  }
}

mkdirSync(out, { recursive: true });
const sourceBytes = publishTree(join(local, 'dashboard'), join(out, 'dashboard'));
if (sourceBytes >= 60_000) throw new Error('Dashboard must be under 60,000 bytes');
publishTree(join(local, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify(board) + '\n');
const run = { snapshot, expected };
writeFileSync(join(out, 'data.js'), 'globalThis.RadarInput = ' + JSON.stringify(run) + ';\n');
const dossier = buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 3, max_bytes: 524_288 },
});
if (dossier.byteLength > 1_572_864) throw new Error('Dossier exceeds 1.5 MiB');
writeFileSync(join(out, 'dossier.json'), dossier);
const groups = Object.groupBy(rows, row => row.plan.verdict);
const mix = ['FARM', 'MARGINAL', 'SKIP'].map(verdict => `${groups[verdict]?.length ?? 0} ${verdict}`).join(' / ');
console.log(`Forward Window v5 · ${board.rows.length} ranks · watchlist ${watched}/${snapshot.watchlist.length} · ledger ${accounted}/${snapshot.protocols.length} · ${mix} · ${dossier.byteLength} dossier bytes`);
