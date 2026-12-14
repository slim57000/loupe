#!/usr/bin/env bash
# Installation ET mise à jour de Loupe sur un VPS Ubuntu (Docker + Caddy). Ce script peut être relancé autant
# de fois que nécessaire : la deuxième exécution met à jour sur place au lieu d'échouer.
#
# Usage : sudo ./deploy/installer-vps.sh loupe.exemple.org
#
# Ce qu'il fait, dans l'ordre :
#   1. vérifie le domaine (nom complet : lettres, chiffres, points et tirets seulement) ;
#   2. installe les outils système et Docker s'ils manquent ;
#   3. clone le dépôt dans /opt/loupe, ou le met à jour (git pull --ff-only, sur la branche déjà extraite) ;
#   4. vérifie que les ports 80 et 443 sont libres, ou déjà tenus par le Caddy de Loupe ;
#   5. règle le pare-feu ufw : port(s) SSH réellement utilisé(s), 80 et 443 ; tout le reste est refusé en entrée ;
#   6. écrit CADDY_DOMAIN dans /opt/loupe/.env (créé depuis .env.example, jamais écrasé) ;
#   7. compare le DNS du domaine aux adresses de ce serveur (aucun service tiers n'est appelé) ;
#   8. construit et lance : docker compose --profile https up -d --build ;
#   9. attend que https://<domaine>/healthz réponde.
set -euo pipefail

REPO_URL="https://github.com/slim57000/loupe.git"
# Dossier d'installation (LOUPE_INSTALL_DIR et LOUPE_OS_RELEASE ne servent qu'aux tests du script : ne pas les utiliser en production).
INSTALL_DIR="${LOUPE_INSTALL_DIR:-/opt/loupe}"

etape() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }
info() { printf '    %s\n' "$1"; }
alerte() { printf '\033[1;33m[attention] %s\033[0m\n' "$1"; }
echec() { printf '\033[1;31m[erreur] %s\033[0m\n' "$1" >&2; exit 1; }

en_cas_d_erreur() {
  printf '\n\033[1;31m[erreur] Le script s'"'"'est arrêté à la ligne %s.\033[0m\n' "$1" >&2
  printf '    Corrige la cause indiquée au-dessus, puis relance la même commande : le script reprend sans rien casser.\n' >&2
}
trap 'en_cas_d_erreur $LINENO' ERR

# ------------------------------------------------------------------ fonctions

# Écrit NOM=valeur dans un fichier d'environnement : remplace la ligne si elle existe, l'ajoute sinon
# (même si le fichier est conservé d'une ancienne version et n'a pas la ligne). La valeur est déjà validée par l'appelant.
definir_variable() {
  local fichier="$1" nom="$2" valeur="$3"
  if grep -q "^${nom}=" "$fichier"; then
    sed -i "s|^${nom}=.*|${nom}=${valeur}|" "$fichier"
  else
    # retour à la ligne final s'il manque, puis la variable
    [ -z "$(tail -c1 "$fichier")" ] || printf '\n' >> "$fichier"
    printf '%s=%s\n' "$nom" "$valeur" >> "$fichier"
  fi
}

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

# Vrai si le conteneur Caddy de CE dépôt tourne déjà (installation précédente à mettre à jour).
caddy_de_loupe_en_service() {
  [ -f "$INSTALL_DIR/docker-compose.yml" ] || return 1
  [ -n "$(CADDY_DOMAIN="$DOMAIN" docker compose --project-directory "$INSTALL_DIR" --profile https ps --status running -q caddy 2>/dev/null)" ]
}

# ------------------------------------------------------------------ vérifications de départ

case "${1:-}" in
  -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac

[ "$(id -u)" -eq 0 ] || echec "Relance ce script avec sudo."

DOMAIN="${1:-}"
[ -n "$DOMAIN" ] || echec "Indique le domaine public, par exemple : sudo ./deploy/installer-vps.sh loupe.exemple.org"
DOMAIN_SAISI="$DOMAIN"
DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')"
# Étiquettes de 1 à 63 caractères (lettres, chiffres, tirets au milieu) séparées par des points, la dernière commençant
# par une lettre. Aucun autre caractère : le domaine est écrit dans .env et lu par Caddy, il ne doit rien pouvoir injecter.
DOMAINE_VALIDE='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
if [ "${#DOMAIN}" -gt 253 ] || ! [[ "$DOMAIN" =~ $DOMAINE_VALIDE ]]; then
  echec "« $DOMAIN_SAISI » n'est pas un nom de domaine valide. Utilise le nom complet (lettres, chiffres, points et tirets), par exemple loupe.exemple.org."
fi

# shellcheck disable=SC1091
. "${LOUPE_OS_RELEASE:-/etc/os-release}"
[ "${ID:-}" = "ubuntu" ] || echec "Ce script vise Ubuntu. Distribution détectée : ${PRETTY_NAME:-inconnue}"

# Mémoire : le swap compte (une fois créé comme indiqué plus bas, l'avertissement disparaît).
MEMO_MB=$(( ($(awk '/^MemTotal/ { print $2 }' /proc/meminfo) + $(awk '/^SwapTotal/ { print $2 }' /proc/meminfo)) / 1024 ))
if [ "$MEMO_MB" -lt 1900 ]; then
  alerte "Le serveur a ${MEMO_MB} Mo de mémoire (RAM + swap). La construction Docker peut échouer par manque de mémoire."
  info "Ajoute du swap avant de continuer :"
  info "  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile"
  info "  echo '/swapfile none swap sw 0 0' | tee -a /etc/fstab"
  # Question posée seulement dans un terminal, et pas pour une mise à jour (Loupe déjà installé).
  if [ ! -d "$INSTALL_DIR/.git" ] && [ -t 0 ]; then
    read -r -p "Continuer quand même ? [o/N] " reponse || reponse=""
    [ "$reponse" = "o" ] || [ "$reponse" = "O" ] || echec "Annulé."
  fi
fi

# ------------------------------------------------------------------ système

etape "Outils système"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates git ufw iproute2 >/dev/null
info "curl, git, ufw et iproute2 sont présents."

etape "Docker Engine"
if command -v docker >/dev/null 2>&1; then
  info "Docker est déjà installé : $(docker --version)"
else
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$(dpkg --print-architecture)" "$VERSION_CODENAME" > /etc/apt/sources.list.d/docker.list
  if apt-get update -qq && apt-get install -y -qq \
      docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null 2>&1; then
    info "Installé depuis le dépôt officiel Docker."
  else
    alerte "Docker.com ne publie pas encore de paquets pour « $VERSION_CODENAME ». Repli sur les dépôts Ubuntu."
    rm -f /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker.io docker-compose-v2 >/dev/null
  fi
fi
systemctl enable --now docker
docker compose version >/dev/null 2>&1 \
  || echec "Le module « docker compose » est absent. Installe docker-compose-plugin (ou docker-compose-v2) puis relance."
info "$(docker --version) — $(docker compose version)"

# ------------------------------------------------------------------ dépôt

etape "Dépôt Loupe"
if [ -d "$INSTALL_DIR/.git" ]; then
  info "Mise à jour de $INSTALL_DIR (version actuelle : $(git -C "$INSTALL_DIR" rev-parse --short HEAD))"
  git -C "$INSTALL_DIR" pull --ff-only \
    || echec "git pull a échoué dans $INSTALL_DIR (modifications locales ou branche divergente). Regarde : git -C $INSTALL_DIR status"
else
  [ ! -e "$INSTALL_DIR" ] || echec "$INSTALL_DIR existe déjà et n'est pas un dépôt Git. Déplace-le ou supprime-le."
  git clone --quiet "$REPO_URL" "$INSTALL_DIR"
  info "Cloné dans $INSTALL_DIR"
fi
info "Version installée : $(git -C "$INSTALL_DIR" log -1 --format='%h %cs %s')"

# ------------------------------------------------------------------ ports 80 et 443

etape "Ports 80 et 443"
CADDY_DEJA_EN_SERVICE=0
if caddy_de_loupe_en_service; then
  CADDY_DEJA_EN_SERVICE=1
  info "80 et 443 sont déjà tenus par le Caddy de Loupe (installation existante) : mise à jour sur place."
else
  for port in 80 443; do
    occupant=$(ss -Hltnp "sport = :$port" 2>/dev/null || true)
    if [ -n "$occupant" ]; then
      printf '%s\n' "$occupant" | sed 's/^/    /' >&2
      echec "Le port $port est déjà utilisé par un autre programme (ci-dessus). Arrête-le (nginx, apache, un autre Caddy...) puis relance le script."
    fi
  done
  info "80 et 443 sont disponibles."
fi

# ------------------------------------------------------------------ pare-feu

etape "Pare-feu (ufw)"
PORTS_SSH=$(ports_ssh)
if [ -z "$PORTS_SSH" ]; then
  alerte "Port SSH introuvable : j'utilise 22. Si SSH écoute ailleurs, interromps (Ctrl+C) et ouvre ce port à la main avant de relancer : ufw allow <port>/tcp"
  PORTS_SSH=22
fi
# Les autorisations d'abord, le refus par défaut ensuite : jamais de moment où SSH serait fermé.
for port in $PORTS_SSH; do
  ufw allow "$port/tcp" >/dev/null
done
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
info "Entrées autorisées : SSH (port $(printf '%s' "$PORTS_SSH" | tr '\n' ' ')), 80 (HTTP, certificat TLS), 443 (HTTPS, TCP). Tout le reste est refusé."
info "ufw ne filtre pas les ports publiés par Docker : seuls 80 et 443 le sont ici (le port 3000 reste sur 127.0.0.1)."

# ------------------------------------------------------------------ configuration

etape "Configuration"
if [ -f "$INSTALL_DIR/.env" ]; then
  info "Fichier .env conservé."
  if grep -Eq '^[A-Z0-9_]*(_KEY|_ID|_SECRET|_TOKEN)=' "$INSTALL_DIR/.env"; then
    alerte "Ce .env contient des anciennes clés. Loupe 2 n'en utilise aucune et ne les transmet plus au conteneur : tu peux les supprimer."
  fi
else
  cp "$INSTALL_DIR/.env.example" "$INSTALL_DIR/.env"
  info "Fichier .env créé depuis .env.example."
fi
chmod 600 "$INSTALL_DIR/.env"
definir_variable "$INSTALL_DIR/.env" CADDY_DOMAIN "$DOMAIN"
info "CADDY_DOMAIN=$DOMAIN"
info "Aucune clé n'est nécessaire : Loupe est gratuit et sans compte. Le fichier .env ne sert qu'à régler le domaine et les limites."

# ------------------------------------------------------------------ DNS

etape "Enregistrement DNS"
IP_DNS=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR == 1 { print $1 }' || true)
IPS_LOCALES=$(ip -4 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }' || true)
ATTENTES=30
if [ -z "$IP_DNS" ]; then
  alerte "Le domaine $DOMAIN n'a pas (encore) d'enregistrement A visible depuis ce serveur."
  info "Crée un enregistrement A pour $DOMAIN vers l'adresse publique du serveur (tableau de bord de ton hébergeur), attends sa propagation, puis relance ce script."
  info "Pour connaître l'adresse publique, lance toi-même : curl -4 https://ifconfig.me   (ce script n'appelle aucun service tiers)."
  ATTENTES=6
elif printf '%s\n' "$IPS_LOCALES" | grep -qx "$IP_DNS"; then
  info "$DOMAIN pointe vers $IP_DNS, adresse de ce serveur."
else
  info "$DOMAIN pointe vers $IP_DNS."
  alerte "Cette adresse n'est portée par aucune interface de ce serveur (adresses locales : $(printf '%s' "$IPS_LOCALES" | tr '\n' ' '))."
  info "C'est normal si l'hébergeur traduit les adresses (NAT) ; sinon corrige l'enregistrement A, sans quoi Caddy n'obtiendra pas de certificat."
fi

# ------------------------------------------------------------------ construction et démarrage

etape "Construction et démarrage"
cd "$INSTALL_DIR"
docker compose --profile https up -d --build
if [ "$CADDY_DEJA_EN_SERVICE" -eq 1 ]; then
  # admin off : pas de « caddy reload ». Un Caddyfile modifié n'est relu qu'au redémarrage du conteneur, et compose
  # ne recrée pas Caddy quand seul le contenu de ce fichier change : on le redémarre (quelques secondes ; les
  # certificats sont dans un volume et sont conservés).
  docker compose --profile https restart caddy
  info "Caddy redémarré pour relire le Caddyfile."
fi

etape "Vérification"
URL="https://$DOMAIN/healthz"
for tentative in $(seq 1 "$ATTENTES"); do
  if curl -fsS --max-time 5 "$URL" 2>/dev/null | grep -q '"ok"'; then
    info "Loupe répond sur $URL"
    printf '\n\033[1;32mLoupe est en ligne sur https://%s\033[0m\n' "$DOMAIN"
    printf 'Journal : cd %s && docker compose --profile https logs -f loupe\n' "$INSTALL_DIR"
    printf 'État    : cd %s && docker compose --profile https ps\n' "$INSTALL_DIR"
    printf 'Arrêter : cd %s && docker compose --profile https down\n' "$INSTALL_DIR"
    printf 'Mettre à jour : relance simplement ce script.\n'
    exit 0
  fi
  info "Tentative $tentative/$ATTENTES — Caddy obtient le certificat TLS…"
  sleep 10
done

alerte "Le site ne répond pas encore. Diagnostic :"
info "cd $INSTALL_DIR && docker compose --profile https logs --tail=50 caddy"
info "cd $INSTALL_DIR && docker compose --profile https ps"
info "Causes fréquentes : le DNS ne pointe pas encore vers ce serveur, ou les ports 80 et 443 sont bloqués en amont (pare-feu de l'hébergeur)."
exit 1
