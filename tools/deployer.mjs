/**
 * Construit UMBRA pour plagnito.com/umbra et le pose dans un dépôt Atlas :
 *   node tools/deployer.mjs --atlas <dossier du dépôt Atlas>
 *
 *   src/web/public/umbra.html           la page
 *   src/web/public/umbra/assets/        ses fichiers
 *   src/modules/umbra/rejeu.mjs         la simulation, pour rejouer les parties côté serveur
 *   scripts/fixtures/umbra-partie.json  une partie gagnée, pour le test d'Atlas
 *
 * La version autonome (`npm run build`) n'a ni classement ni appel réseau.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--atlas');
const atlas = at > 0 && process.argv[at + 1] ? resolve(process.argv[at + 1]) : null;
if (!atlas || !existsSync(join(atlas, 'src/web/server.js'))) {
  console.error('Usage : node tools/deployer.mjs --atlas <dossier du dépôt Atlas>');
  process.exit(1);
}

const out = join(root, 'build', 'atlas');
rmSync(out, { recursive: true, force: true });
await viteBuild({ root, mode: 'atlas', logLevel: 'warn', build: { outDir: out } });

let commit = 'inconnu';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch { /* hors d'un dépôt git */ }
const bannerText = `UMBRA, ${commit}. Fichier construit par le dépôt random-game-gauntlet (tools/deployer.mjs) : ne pas modifier ici.`;

const pub = join(atlas, 'src/web/public');
rmSync(join(pub, 'umbra'), { recursive: true, force: true });
mkdirSync(join(pub, 'umbra'), { recursive: true });
cpSync(join(out, 'assets'), join(pub, 'umbra/assets'), { recursive: true });
const html = readFileSync(join(out, 'index.html'), 'utf8').replace(/\r\n/g, '\n').replace('<html lang="en">', `<html lang="en">\n  <!-- ${bannerText} -->`);
writeFileSync(join(pub, 'umbra.html.tmp'), html);
renameSync(join(pub, 'umbra.html.tmp'), join(pub, 'umbra.html'));

mkdirSync(join(atlas, 'src/modules/umbra'), { recursive: true });
await build({
  entryPoints: [join(root, 'src/server/worker.ts')],
  outfile: join(atlas, 'src/modules/umbra/rejeu.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  charset: 'utf8',
  banner: { js: `// ${bannerText}` },
});
mkdirSync(join(atlas, 'scripts/fixtures'), { recursive: true });
execFileSync(process.execPath, [join(root, 'node_modules/tsx/dist/cli.mjs'), join(root, 'tools/partie-temoin.ts'), '2026-12-23', join(atlas, 'scripts/fixtures/umbra-partie.json')], { stdio: 'inherit' });
console.log(`UMBRA ${commit} posé dans ${atlas}`);
