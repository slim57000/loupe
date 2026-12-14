'use strict';

// Scripts de déploiement : on ne peut pas les exécuter pour de vrai ici (ils installent Docker, règlent ufw, touchent
// à SSH). On les lance donc avec de FAUSSES commandes (docker, git, ufw, ss, sshd... simulés, qui journalisent leurs
// appels) pour vérifier leur logique : validation du domaine, détection du port SSH, deuxième exécution, .env.
// Nécessite bash (absent sous Windows sans Git Bash : les tests sont alors ignorés).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempDir } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const INSTALLER = path.join(ROOT, 'deploy', 'installer-vps.sh');
const SECURE = path.join(ROOT, 'deploy', 'secure-vps.sh');
const hasBash = process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;
const skip = hasBash ? false : 'bash indisponible';

const STUBS = {
  // appels simplement journalisés
  'apt-get': 'echo "apt-get $*" >> "$STUB_LOG"',
  systemctl: 'echo "systemctl $*" >> "$STUB_LOG"',
  ufw: 'echo "ufw $*" >> "$STUB_LOG"',
  sleep: ':',
  install: 'echo "install $*" >> "$STUB_LOG"',
  id: '[ "$1" = "-u" ] && echo 0 || /usr/bin/id "$@"',
  docker: `
echo "docker $*" >> "$STUB_LOG"
case "$*" in
  --version) echo "Docker version 29.0.0" ;;
  "compose version") echo "Docker Compose version v2.40.0" ;;
  *"ps --status running -q caddy"*) [ "\${STUB_CADDY:-0}" = 1 ] && echo "abc123" || true ;;
esac`,
  git: `
echo "git $*" >> "$STUB_LOG"
case "$*" in
  *rev-parse*) echo "abc1234" ;;
  *"log -1"*) echo "abc1234 2026-12-14 Phase 2" ;;
  clone*) target="\${@: -1}"; mkdir -p "$target/.git"; cp "$STUB_REPO/docker-compose.yml" "$STUB_REPO/.env.example" "$target/" ;;
esac`,
  ss: `
case "$*" in
  *"sport = :80"*) [ -n "\${STUB_PORT80:-}" ] && echo "LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:((\\"$STUB_PORT80\\",pid=11,fd=6))" || true ;;
  *"sport = :443"*) : ;;
  *-Hltnp*) [ -n "\${STUB_SSHD_PORT:-}" ] && echo "LISTEN 0 128 0.0.0.0:$STUB_SSHD_PORT 0.0.0.0:* users:((\\"sshd\\",pid=10,fd=3))" || true ;;
  *) : ;;
esac`,
  sshd: '[ -n "${STUB_SSHD_PORT:-}" ] && printf "port %s\\n" "$STUB_SSHD_PORT" || exit 127',
  getent: 'if [ -n "${STUB_DNS:-}" ]; then echo "$STUB_DNS STREAM $2"; else exit 2; fi',
  ip: 'echo "2: eth0    inet 203.0.113.7/24 brd 203.0.113.255 scope global eth0"',
  curl: `
echo "curl $*" >> "$STUB_LOG"
case "$*" in *healthz*) echo '{"ok":true}' ;; esac`
};

async function sandbox(t) {
  const dir = await tempDir('loupe-deploy-');
  const bin = path.join(dir, 'bin');
  await fsp.mkdir(bin);
  for (const [name, body] of Object.entries(STUBS)) {
    await fsp.writeFile(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
  await fsp.writeFile(path.join(dir, 'os-release'), 'ID=ubuntu\nVERSION_CODENAME=noble\nPRETTY_NAME="Ubuntu 24.04"\n');
  await fsp.writeFile(path.join(dir, 'log.txt'), '');
  const install = path.join(dir, 'opt', 'loupe');
  const run = (domain, extra = {}) => {
    const result = spawnSync('bash', [INSTALLER, ...(domain === undefined ? [] : [domain])], {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: dir,
        LOUPE_INSTALL_DIR: install,
        LOUPE_OS_RELEASE: path.join(dir, 'os-release'),
        STUB_LOG: path.join(dir, 'log.txt'),
        STUB_REPO: ROOT,
        STUB_SSHD_PORT: '2222',
        STUB_DNS: '203.0.113.7',
        ...extra
      }
    });
    const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
    return { status: result.status, out: strip(result.stdout), err: strip(result.stderr), log: fs.readFileSync(path.join(dir, 'log.txt'), 'utf8') };
  };
  return { dir, install, run, readEnv: () => fs.readFileSync(path.join(install, '.env'), 'utf8') };
}

test('installateur : première installation (domaine normalisé, port SSH réel, .env, aucun service tiers)', { skip }, async (t) => {
  const box = await sandbox(t);
  const result = box.run('Loupe.Exemple.ORG');
  assert.equal(result.status, 0, result.out + result.err);
  assert.match(box.readEnv(), /^CADDY_DOMAIN=loupe\.exemple\.org$/m);
  assert.equal(fs.statSync(path.join(box.install, '.env')).mode & 0o777, 0o600);
  // pare-feu : le port SSH lu dans sshd -T / ss (2222), jamais supposé ; 22 n'est pas ouvert
  assert.match(result.log, /^ufw allow 2222\/tcp$/m);
  assert.doesNotMatch(result.log, /ufw allow 22\/tcp|OpenSSH/);
  assert.match(result.log, /^ufw allow 80\/tcp$/m);
  assert.match(result.log, /^ufw allow 443\/tcp$/m);
  assert.doesNotMatch(result.log, /udp/);
  assert.match(result.log, /^docker compose --profile https up -d --build$/m);
  assert.doesNotMatch(result.log, /restart caddy/, 'première installation : pas de redémarrage de Caddy');
  // un seul appel curl : la vérification de https://domaine/healthz ; aucun service tiers
  const curls = result.log.split('\n').filter((line) => line.startsWith('curl '));
  assert.equal(curls.length, 1);
  assert.match(curls[0], /https:\/\/loupe\.exemple\.org\/healthz/);
  assert.doesNotMatch(result.log + result.out, /api\.ipify\.org/);
  assert.match(result.out, /pointe vers 203\.0\.113\.7, adresse de ce serveur/);
});

test('installateur : IDEMPOTENT, la deuxième exécution reconnaît son propre Caddy sur 80/443 et met à jour', { skip }, async (t) => {
  const box = await sandbox(t);
  assert.equal(box.run('loupe.exemple.org').status, 0);
  // 2e exécution : le conteneur Caddy de Loupe tourne (docker-proxy tient 80 et 443)
  const again = box.run('loupe.exemple.org', { STUB_CADDY: '1', STUB_PORT80: 'docker-proxy' });
  assert.equal(again.status, 0, again.out + again.err);
  assert.match(again.out, /déjà tenus par le Caddy de Loupe/);
  assert.doesNotMatch(again.out + again.err, /déjà utilisé/);
  assert.match(again.log, /^git -C .* pull --ff-only$/m);
  assert.match(again.log, /^docker compose --profile https up -d --build$/m);
  assert.match(again.log, /^docker compose --profile https restart caddy$/m, 'Caddyfile relu : admin off interdit caddy reload');
  assert.equal([...box.readEnv().matchAll(/^CADDY_DOMAIN=/gm)].length, 1, 'une seule ligne CADDY_DOMAIN');
});

test('installateur : un AUTRE programme sur le port 80 arrête le script avant toute modification', { skip }, async (t) => {
  const box = await sandbox(t);
  const result = box.run('loupe.exemple.org', { STUB_CADDY: '0', STUB_PORT80: 'nginx' });
  assert.equal(result.status, 1);
  assert.match(result.err, /nginx/);
  assert.match(result.err, /Le port 80 est déjà utilisé par un autre programme/);
  assert.doesNotMatch(result.log, /^ufw /m, 'pare-feu intact');
  assert.doesNotMatch(result.log, / up /, 'rien n\'a été lancé');
  assert.equal(fs.existsSync(path.join(box.install, '.env')), false);
});

test('installateur : le domaine est validé AVANT toute commande (aucune injection possible dans .env ni dans sed)', { skip }, async (t) => {
  const box = await sandbox(t);
  for (const domain of ['a|b.org', 'a&b.org', 'x.org;id', 'a\\b.org', 'loupe', '-a.org', 'a b.org', '$(id).org', 'loupe..org', '1.2.3.4', '']) {
    const result = box.run(domain);
    assert.equal(result.status, 1, `« ${domain} » doit être refusé`);
    assert.match(result.err, /domaine/i, domain);
  }
  assert.equal(box.run().status, 1, 'sans argument');
  assert.equal(fs.readFileSync(path.join(box.dir, 'log.txt'), 'utf8'), '', 'aucune commande lancée avant la validation');
});

test('installateur : .env conservé sans ligne CADDY_DOMAIN (ni retour à la ligne final) => la ligne est ajoutée, le reste est gardé', { skip }, async (t) => {
  const box = await sandbox(t);
  await fsp.mkdir(path.join(box.install, '.git'), { recursive: true });
  await fsp.copyFile(path.join(ROOT, 'docker-compose.yml'), path.join(box.install, 'docker-compose.yml'));
  await fsp.writeFile(path.join(box.install, '.env'), 'GOOGLE_VISION_KEY=abc\nRATE_LIMIT=30');
  const result = box.run('loupe.exemple.org');
  assert.equal(result.status, 0, result.out + result.err);
  assert.equal(box.readEnv(), 'GOOGLE_VISION_KEY=abc\nRATE_LIMIT=30\nCADDY_DOMAIN=loupe.exemple.org\n');
  assert.match(result.out, /anciennes clés/);
});

test('installateur : port SSH introuvable => 22 avec un avertissement (jamais en silence) ; DNS absent => explications, pas d\'appel tiers', { skip }, async (t) => {
  const box = await sandbox(t);
  const result = box.run('loupe.exemple.org', { STUB_SSHD_PORT: '', STUB_DNS: '' });
  assert.equal(result.status, 0, result.out + result.err);
  assert.match(result.out, /Port SSH introuvable/);
  assert.match(result.log, /^ufw allow 22\/tcp$/m);
  assert.match(result.out, /n'a pas \(encore\) d'enregistrement A/);
  assert.match(result.out, /curl -4 https:\/\/ifconfig\.me/);
  assert.doesNotMatch(result.log, /ifconfig|ipify/, 'suggéré à l\'utilisateur, jamais appelé par le script');
});

test('scripts de déploiement : pas de port SSH supposé, pas de service tiers, HTTP/3 et BBR conditionnels, aide lisible', { skip }, () => {
  const installer = fs.readFileSync(INSTALLER, 'utf8');
  const secure = fs.readFileSync(SECURE, 'utf8');
  for (const [name, text] of [['installer', installer], ['secure', secure]]) {
    assert.doesNotMatch(text, /ufw (allow|limit) (22|OpenSSH)/, `${name} : port SSH supposé`);
    assert.match(text, /sshd -T/, `${name} : port SSH lu dans la configuration`);
    assert.doesNotMatch(text, /ipify/, `${name} : service tiers`);
    assert.doesNotMatch(text, /Compete|Distribue :| d paquets|80 et 43 /, `${name} : coquille`);
  }
  // BBR : écrit une seule fois, et seulement après avoir vérifié que le noyau le propose
  assert.equal((secure.match(/tcp_congestion_control/g) || []).length, 1);
  assert.ok(secure.indexOf('grep -qw bbr /proc/sys/net/ipv4/tcp_available_congestion_control') < secure.indexOf('tcp_congestion_control = bbr'));
  // 443/udp : une seule règle, derrière le test « docker-compose.yml publie 443:443/udp »
  assert.equal((secure.match(/ufw allow 443\/udp/g) || []).length, 1);
  assert.ok(secure.indexOf('443:443/udp') < secure.indexOf('ufw allow 443/udp'));
  for (const script of [INSTALLER, SECURE]) {
    const help = spawnSync('bash', [script, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage/);
  }
});
