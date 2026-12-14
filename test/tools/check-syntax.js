'use strict';

// « lint » : vérifie la syntaxe de tout le JavaScript du dépôt (serveur, tests, interface), sans
// dépendance. Compatible Windows / Linux / macOS. Tolère l'absence de public/js (interface en cours).
//
//   node test/tools/check-syntax.js            vérifie proxy/ test/ public/js/ (+ public/*.js)
//   node test/tools/check-syntax.js a.js b.mjs vérifie uniquement ces fichiers
//
// Les fichiers de public/ sont des modules ES du navigateur : ils sont vérifiés comme modules.
// Ailleurs, un .js est vérifié comme CommonJS, puis comme module ES si c'est la bonne lecture.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SKIP = new Set(['node_modules', '.git', 'data', 'fixtures', 'coverage']);

function collect(directory, out = []) {
  if (!fs.existsSync(directory)) return out;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (/\.(c|m)?js$/.test(entry.name)) out.push(full);
  }
  return out;
}

function nodeCheck(file) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: result.status === 0, message: (result.stderr || '').trim() };
}

function checkAsModule(file) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'loupe-syntax-'));
  const copy = path.join(temp, 'module.mjs');
  try {
    fs.copyFileSync(file, copy);
    const result = nodeCheck(copy);
    return { ...result, message: result.message.split(copy).join(file) };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function checkFile(file) {
  const relative = path.relative(ROOT, file).split(path.sep).join('/');
  if (file.endsWith('.mjs') || relative.startsWith('public/')) return checkAsModule(file);
  const commonjs = nodeCheck(file);
  if (commonjs.ok) return commonjs;
  if (/import|export|await|module/i.test(commonjs.message)) {
    const asModule = checkAsModule(file);
    if (asModule.ok) return asModule;
  }
  return commonjs;
}

const targets = process.argv.length > 2
  ? process.argv.slice(2).map((arg) => path.resolve(arg))
  : [
    ...collect(path.join(ROOT, 'proxy')),
    ...collect(path.join(ROOT, 'test')),
    ...collect(path.join(ROOT, 'public', 'js')),
    ...fs.existsSync(path.join(ROOT, 'public'))
      ? fs.readdirSync(path.join(ROOT, 'public')).filter((name) => /\.(c|m)?js$/.test(name)).map((name) => path.join(ROOT, 'public', name))
      : []
  ];

let failures = 0;
for (const file of targets) {
  const { ok, message } = checkFile(file);
  if (!ok) {
    failures += 1;
    process.stderr.write(`ERREUR de syntaxe : ${path.relative(ROOT, file)}\n${message}\n`);
  }
}
const hasInterface = fs.existsSync(path.join(ROOT, 'public', 'js'));
process.stdout.write(`${targets.length} fichier(s) JavaScript vérifié(s)${hasInterface ? '' : ' (public/js absent : ignoré)'}, ${failures} erreur(s).\n`);

// Scripts de déploiement : `bash -n` (syntaxe seulement, rien n'est exécuté). Ignoré si bash est absent (Windows sans Git Bash).
if (process.argv.length <= 2) {
  const directory = path.join(ROOT, 'deploy');
  const scripts = fs.existsSync(directory) ? fs.readdirSync(directory).filter((name) => name.endsWith('.sh')).map((name) => path.join(directory, name)) : [];
  let shellFailures = 0;
  let checked = 0;
  for (const script of scripts) {
    const result = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
    if (result.error) break;
    checked += 1;
    if (result.status !== 0) {
      shellFailures += 1;
      process.stderr.write(`ERREUR de syntaxe : ${path.relative(ROOT, script)}\n${(result.stderr || '').trim()}\n`);
    }
  }
  failures += shellFailures;
  process.stdout.write(`${checked} script(s) shell vérifié(s) (bash -n), ${shellFailures} erreur(s).\n`);
}
process.exit(failures ? 1 : 0);
