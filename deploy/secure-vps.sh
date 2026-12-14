#!/usr/bin/env bash
# Durcissement d'un VPS Ubuntu pour héberger Loupe, en gardant l'accès SSH par mot de passe. Aucune clé n'est
# nécessaire. Ce script peut être relancé sans risque (il réécrit les mêmes fichiers de configuration).
#
# Ce qui change : root ne peut plus se connecter directement en SSH, les tentatives répétées sont bannies (fail2ban),
# le pare-feu ufw n'ouvre que le port SSH réellement utilisé (avec limite de tentatives), 80 et 443 (443/udp seulement
# si docker-compose.yml publie vraiment HTTP/3), les mises à jour de sécurité s'appliquent seules, le noyau perd quelques
# options inutiles, les journaux sont plafonnés et le démon Docker reçoit trois réglages (voir plus bas).
#
# Ce qui ne change pas : le mot de passe reste valide, aucun fichier n'est déplacé et le rechargement de SSH ne coupe
# pas la session en cours. Attention : les redirections de ports SSH (tunnels, ssh -L) sont désactivées.
#
# Usage :
#   sudo ./deploy/secure-vps.sh --utilisateur loupe
#   sudo ./deploy/secure-vps.sh            # durcit sans créer de compte (il faut déjà un compte non root avec sudo)
set -euo pipefail

UTILISATEUR=""
CREER_COMPTE=0
INSTALL_DIR="/opt/loupe"

etape() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
info() { printf '    %s\n' "$1"; }
alerte() { printf '\033[1;33m[attention] %s\033[0m\n' "$1"; }
echec() { printf '\033[1;31m[erreur] %s\033[0m\n' "$1" >&2; exit 1; }

en_cas_d_erreur() {
  printf '\n\033[1;31m[erreur] Le script s'"'"'est arrêté à la ligne %s.\033[0m\n' "$1" >&2
  printf '    Corrige la cause indiquée au-dessus, puis relance la même commande.\n' >&2
}
trap 'en_cas_d_erreur $LINENO' ERR

# Ports TCP sur lesquels SSH répond réellement : configuration (sshd -T), écouteurs sshd (ss),
# sessions SSH en cours (ss, SSH_CONNECTION). Un numéro par ligne, sans doublon.
ports_ssh() {
  local liste=""
  if command -v sshd >/dev/null 2>&1; then
    liste+=" $(sshd -T 2>/dev/null | awk 'tolower($1) == "port" { print $2 }')"
  fi
  if command -v ss >/dev/null 2>&1; then
    liste+=" $(ss -Hltnp 2>/dev/null | awk '/"sshd"/ { n = split($4, a, ":"); print a[n] }')"
    liste+=" $(ss -Htnp 2>/dev/null | awk '$1 == "ESTAB" && /"sshd"/ { n = split($4, a, ":"); print a[n] }')"
  fi
  if [ -n "${SSH_CONNECTION:-}" ]; then
    liste+=" $(printf '%s' "$SSH_CONNECTION" | awk '{ print $4 }')"
  fi
  # shellcheck disable=SC2086  # découpage voulu : un numéro par mot
  printf '%s\n' $liste | grep -E '^[0-9]{1,5}$' | awk '$1 >= 1 && $1 <= 65535' | sort -un || true
}

# Recharge SSH (le service s'appelle « ssh » sur Ubuntu, « sshd » ailleurs).
recharger_ssh() {
  systemctl reload ssh 2>/dev/null || systemctl reload sshd
}

while [ $# -gt 0 ]; do
  case "$1" in
    --utilisateur) UTILISATEUR="${2:-}"; CREER_COMPTE=1; shift 2 || shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echec "Option inconnue : $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || echec "Relance ce script avec sudo."
# shellcheck disable=SC1091
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || echec "Ce script vise Ubuntu. Distribution détectée : ${PRETTY_NAME:-inconnue}"

export DEBIAN_FRONTEND=noninteractive

# Le port SSH est détecté AVANT de toucher à quoi que ce soit : le pare-feu et fail2ban en ont besoin.
PORTS_SSH=$(ports_ssh)
if [ -z "$PORTS_SSH" ]; then
  alerte "Port SSH introuvable : j'utilise 22. Si SSH écoute ailleurs, interromps (Ctrl+C) : sinon le pare-feu pourrait te fermer la porte."
  PORTS_SSH=22
fi
PORTS_SSH_LISTE=$(printf '%s' "$PORTS_SSH" | tr '\n' ',' | sed 's/,$//')

etape "Compte administrateur non root"
if [ "$CREER_COMPTE" -eq 1 ]; then
  [ -n "$UTILISATEUR" ] || echec "Indique --utilisateur <nom>."
  [ "$UTILISATEUR" != "root" ] || echec "Choisis un nom différent de root."
  [[ "$UTILISATEUR" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] \
    || echec "Nom de compte invalide : minuscules, chiffres, tiret et tiret bas seulement (32 caractères au plus)."
  if id "$UTILISATEUR" >/dev/null 2>&1; then
    info "Le compte $UTILISATEUR existe déjà."
  else
    adduser --gecos "Loupe" "$UTILISATEUR"
    info "Compte créé. Note bien le mot de passe choisi."
  fi
  usermod -aG sudo "$UTILISATEUR"
  info "$UTILISATEUR fait partie du groupe sudo."
fi
# Garde-fou : interdire root sans compte de remplacement enfermerait l'administrateur dehors.
COMPTES_SUDO=$(getent group sudo 2>/dev/null | cut -d: -f4 | tr ',' '\n' | grep -vx root | tr '\n' ' ' || true)
[ -n "${COMPTES_SUDO// /}" ] \
  || echec "Aucun compte non root avec sudo : interdire root en SSH te fermerait l'accès. Relance avec : sudo ./deploy/secure-vps.sh --utilisateur <nom>"
info "Comptes avec sudo : $COMPTES_SUDO"
info "Vérifie que tu peux te connecter avec l'un d'eux (autre terminal) avant de fermer cette session."

etape "SSH : root interdit, mot de passe conservé"
SSH_CONF=/etc/ssh/sshd_config.d/99-loupe-hardening.conf
mkdir -p /etc/ssh/sshd_config.d
[ ! -f "$SSH_CONF" ] || cp -p "$SSH_CONF" "$SSH_CONF.avant"
cat > "$SSH_CONF" <<'EOF'
# Généré par deploy/secure-vps.sh
PermitRootLogin no
PasswordAuthentication yes
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
MaxSessions 5
LoginGraceTime 30
AllowAgentForwarding no
AllowTcpForwarding no
X11Forwarding no
EOF
chmod 644 "$SSH_CONF"
if ! sshd -t; then
  # Configuration refusée : on remet l'ancienne (ou on retire la nôtre) avant de quitter.
  if [ -f "$SSH_CONF.avant" ]; then mv -f "$SSH_CONF.avant" "$SSH_CONF"; else rm -f "$SSH_CONF"; fi
  echec "Configuration SSH invalide, retirée. SSH n'a pas été rechargé."
fi
rm -f "$SSH_CONF.avant"

# 99- est lu après 50-cloud-init.conf, donc c'est lui qui gagne : on le vérifie sur la configuration effective.
EFFECTIF=$(sshd -T 2>/dev/null | grep -iE '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) ' || true)
printf '%s\n' "$EFFECTIF" | sed 's/^/    /'
printf '%s\n' "$EFFECTIF" | grep -qi '^permitrootlogin no' \
  || echec "PermitRootLogin n'est pas « no » dans la configuration effective : abandon avant rechargement."

recharger_ssh
info "SSH rechargé. La session en cours reste ouverte."

etape "Paquets : mises à jour automatiques, pare-feu, fail2ban"
apt-get update -qq
apt-get install -y -qq unattended-upgrades needrestart ufw fail2ban >/dev/null
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
cat > /etc/apt/apt.conf.d/52unattended-upgrades-local <<'EOF'
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
Unattended-Upgrade::MinimalSteps "true";
EOF
printf 'Dpkg::Options::="--force-confdef";\nDpkg::Options::="--force-confold";\n' > /etc/apt/apt.conf.d/55loupe-unattended
info "Patches de sécurité appliqués automatiquement, sans redémarrage automatique."

etape "Pare-feu ufw : SSH, 80 et 443"
# Les autorisations d'abord, le refus par défaut ensuite.
for port in $PORTS_SSH; do
  # « limit » = autoriser avec une limite de tentatives ; on retire ensuite une éventuelle règle « allow » simple
  # (posée par installer-vps.sh), qui, venant avant, rendrait la limite inopérante.
  ufw limit "$port/tcp" comment 'SSH avec limite de tentatives' >/dev/null 2>&1 || ufw allow "$port/tcp" >/dev/null
  ufw delete allow "$port/tcp" >/dev/null 2>&1 || true
done
ufw allow 80/tcp comment 'HTTP pour le certificat TLS' >/dev/null
ufw allow 443/tcp comment 'HTTPS' >/dev/null
# 443/udp (HTTP/3) : seulement si le dépôt le publie réellement ; sinon Caddy doit aussi avoir HTTP/3 désactivé.
COMPOSE="$INSTALL_DIR/docker-compose.yml"
HTTP3_PUBLIE=0
if [ -f "$COMPOSE" ] && grep -Eq '^[[:space:]]*-[[:space:]]*"?([0-9.]+:)?443:443/udp"?' "$COMPOSE"; then
  HTTP3_PUBLIE=1
  ufw allow 443/udp comment 'HTTP/3' >/dev/null
fi
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
info "Entrées autorisées : SSH (port $PORTS_SSH_LISTE, avec limite de tentatives), 80/tcp, 443/tcp. Tout le reste est refusé."
if [ "$HTTP3_PUBLIE" -eq 1 ]; then
  info "443/udp ouvert : docker-compose.yml publie HTTP/3."
  if [ -f "$INSTALL_DIR/Caddyfile" ] && grep -Eq 'protocols[[:space:]]+h1[[:space:]]+h2([[:space:]]*(#.*)?)?$' "$INSTALL_DIR/Caddyfile"; then
    alerte "HTTP/3 est publié par Docker mais désactivé dans le Caddyfile (« protocols h1 h2 ») : l'un des deux est en trop."
  fi
else
  info "443/udp reste fermé : docker-compose.yml ne publie pas HTTP/3."
  if [ -f "$INSTALL_DIR/Caddyfile" ] && ! grep -Eq 'protocols[[:space:]]+h1[[:space:]]+h2' "$INSTALL_DIR/Caddyfile"; then
    alerte "Le Caddyfile n'a pas « servers { protocols h1 h2 } » : Caddy annoncerait HTTP/3 sans que le port UDP soit ouvert. Mets le dépôt à jour (installer-vps.sh)."
  fi
fi

etape "fail2ban"
JAIL=/etc/fail2ban/jail.local
if [ -f "$JAIL" ] && ! grep -q 'Généré par deploy/secure-vps.sh' "$JAIL" && [ ! -f "$JAIL.avant-loupe" ]; then
  cp -p "$JAIL" "$JAIL.avant-loupe"
  info "Ancien jail.local sauvegardé dans $JAIL.avant-loupe"
fi
cat > "$JAIL" <<EOF
# Généré par deploy/secure-vps.sh
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 4
bantime.increment = true
bantime.rndtime = 15m
bantime.maxtime = 1w
ignoreip = 127.0.0.1/8 ::1
banaction = ufw
backend  = systemd

[sshd]
enabled = true
port    = $PORTS_SSH_LISTE
mode    = aggressive
maxretry = 3
findtime = 10m
bantime  = 1h
EOF
systemctl enable fail2ban >/dev/null 2>&1
systemctl restart fail2ban
sleep 3
info "Jail sshd : $(fail2ban-client status sshd 2>/dev/null | grep -i 'currently banned' | sed 's/^[[:space:]|`-]*//' || true)"

etape "Durcissement noyau"
SYSCTL=/etc/sysctl.d/99-loupe-hardening.conf
cat > "$SYSCTL" <<'EOF'
# Généré par deploy/secure-vps.sh
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.secure_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.conf.default.accept_source_route = 0
net.ipv4.conf.all.log_martians = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_ignore_bogus_error_responses = 1
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_rfc1337 = 1
kernel.randomize_va_space = 2
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
kernel.yama.ptrace_scope = 1
kernel.unprivileged_bpf_disabled = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
fs.protected_fifos = 2
fs.protected_regular = 2
fs.suid_dumpable = 0
EOF
# BBR seulement si le noyau le propose : sur un VPS sans ce module, un réglage refusé ne doit rien interrompre.
modprobe tcp_bbr 2>/dev/null || true
if grep -qw bbr /proc/sys/net/ipv4/tcp_available_congestion_control 2>/dev/null; then
  printf 'net.ipv4.tcp_congestion_control = bbr\n' >> "$SYSCTL"
  info "BBR disponible : activé."
else
  info "BBR indisponible sur ce noyau : réglage ignoré."
fi
SYSCTL_ERREURS=$(mktemp)
if ! sysctl -p "$SYSCTL" >/dev/null 2>"$SYSCTL_ERREURS"; then
  alerte "Certains réglages noyau n'ont pas pu être appliqués (noyau ou conteneur limité) ; les autres le sont :"
  sed 's/^/    /' "$SYSCTL_ERREURS"
fi
rm -f "$SYSCTL_ERREURS"
info "$(grep -c '^[a-z]' "$SYSCTL") réglages écrits dans $SYSCTL."

etape "Journaux plafonnés"
mkdir -p /var/log/journal /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/99-loupe.conf <<'EOF'
# Généré par deploy/secure-vps.sh
[Journal]
Storage=persistent
SystemMaxUse=200M
EOF
systemctl restart systemd-journald
info "Journaux persistés, 200 Mo au maximum."

etape "Docker"
if command -v docker >/dev/null 2>&1; then
  # Trois réglages ajoutés à /etc/docker/daemon.json SANS toucher aux autres (data-root, miroirs, DNS... d'un
  # fichier existant). Fichier illisible ou python3 absent : rien n'est modifié.
  if command -v python3 >/dev/null 2>&1; then
    mkdir -p /etc/docker
    codes=0
    python3 - /etc/docker/daemon.json <<'PY' || codes=$?
import json, os, shutil, sys
path = sys.argv[1]
wanted = {"live-restore": True, "no-new-privileges": True, "log-driver": "json-file"}
wanted_opts = {"max-size": "10m", "max-file": "3"}
config = {}
if os.path.exists(path):
    try:
        with open(path, encoding="utf-8") as handle:
            config = json.load(handle)
        if not isinstance(config, dict):
            raise ValueError("pas un objet JSON")
    except ValueError:
        sys.exit(2)
before = json.dumps(config, sort_keys=True)
config.update(wanted)
options = config.get("log-opts")
config["log-opts"] = {**(options if isinstance(options, dict) else {}), **wanted_opts}
if json.dumps(config, sort_keys=True) == before:
    sys.exit(10)
if os.path.exists(path) and not os.path.exists(path + ".avant-loupe"):
    shutil.copy2(path, path + ".avant-loupe")
with open(path, "w", encoding="utf-8") as handle:
    json.dump(config, handle, indent=2)
    handle.write("\n")
PY
    case "$codes" in
      0) systemctl reload docker 2>/dev/null || systemctl restart docker
         info "daemon.json mis à jour (ancienne version : daemon.json.avant-loupe), Docker rechargé : live-restore actif, journaux des conteneurs limités à 3 x 10 Mo (conteneurs créés ensuite)." ;;
      10) info "daemon.json déjà à jour." ;;
      *) alerte "/etc/docker/daemon.json n'est pas un JSON valide : réglages Docker non appliqués (fichier laissé tel quel)." ;;
    esac
  else
    alerte "python3 est absent : réglages Docker non appliqués. Ajoute à la main dans /etc/docker/daemon.json : live-restore, no-new-privileges et la rotation des journaux."
  fi
  info "Rappel : le groupe docker vaut root, n'y ajoute aucun compte."
else
  info "Docker absent : lance d'abord deploy/installer-vps.sh."
fi

etape "Permissions de Loupe"
if [ -f "$INSTALL_DIR/.env" ]; then
  chmod 600 "$INSTALL_DIR/.env"
  info "$INSTALL_DIR/.env en 600."
else
  info "$INSTALL_DIR/.env absent."
fi

etape "État final"
info "Ports en écoute :"
ss -Hltn | sed 's/^/    /'
info "Pare-feu :"
ufw status 2>/dev/null | sed 's/^/    /' || true
info "Espace disque :"
df -h / | sed 's/^/    /'

printf '\n\033[1;32mDurcissement terminé.\033[0m\n'
info "Garde cette session ouverte, puis teste la connexion dans un autre terminal."
info "Pour annuler la configuration SSH : sudo rm -f /etc/ssh/sshd_config.d/99-loupe-hardening.conf && sudo systemctl reload ssh"
