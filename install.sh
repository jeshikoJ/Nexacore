#!/usr/bin/env bash
# NexaCore installer / upgrader (Phase 1 + 2)
# Target: Ubuntu 22.04 / 24.04 VPS, run as root:
#   bash install.sh
# Safe to re-run: keeps the admin password, panel data, sites, mail and SSL settings.
set -euo pipefail

PANEL_DIR=/opt/hostpanel
PANEL_PORT=2083            # public HTTPS port for the panel
API_PORT=3080              # internal Node API (127.0.0.1 only)
PHP_VERSIONS="7.4 8.1 8.2 8.3 8.4"
DEFAULT_PHP=8.3
PMA_VERSION=5.2.2
RC_VERSION=1.6.11          # Roundcube webmail
ADMINER_VERSION=5.4.1      # DB admin for PostgreSQL + MySQL
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"

[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
. /etc/os-release
[[ "$ID" == "ubuntu" ]] || { echo "Ubuntu 22.04/24.04 required"; exit 1; }

log(){ echo -e "\n\033[1;34m==> $*\033[0m"; }
export DEBIAN_FRONTEND=noninteractive

log "Base packages"
apt-get update -y
apt-get install -y software-properties-common curl wget unzip zip tar gnupg ca-certificates \
  lsb-release ufw nginx mariadb-server certbot rsync acl openssl git

log "PHP $PHP_VERSIONS (ondrej PPA)"
add-apt-repository -y ppa:ondrej/php
apt-get update -y
EXT="fpm cli mysql pgsql curl gd mbstring xml zip intl bcmath soap imagick opcache readline sqlite3"
for v in $PHP_VERSIONS; do
  pkgs=""; for e in $EXT; do pkgs="$pkgs php$v-$e"; done
  apt-get install -y $pkgs || echo "WARN: some php$v packages failed"
  # disable the default www pool listening on a shared socket for non-default versions
  # panel-managed php.ini overrides (editable from Panel > PHP)
  if [ -d /etc/php/$v/fpm/conf.d ] && [ ! -f /etc/php/$v/fpm/conf.d/99-hostpanel.ini ]; then
    printf 'memory_limit = 512M\nupload_max_filesize = 100G\npost_max_size = 0\nmax_execution_time = 0\nmax_input_time = -1\nmax_input_vars = 10000\n' \
      > /etc/php/$v/fpm/conf.d/99-hostpanel.ini
  fi
  # production: warnings/notices are not sent to the browser or flooded into FastCGI headers (avoids 502s)
  if [ -f /etc/php/$v/fpm/conf.d/99-hostpanel.ini ] && ! grep -q '^error_reporting' /etc/php/$v/fpm/conf.d/99-hostpanel.ini; then
    printf 'error_reporting = E_ALL & ~E_DEPRECATED & ~E_NOTICE & ~E_WARNING\ndisplay_errors = Off\n' >> /etc/php/$v/fpm/conf.d/99-hostpanel.ini
  fi
  systemctl enable --now php$v-fpm || true
done

log "Node.js 20 + PM2"
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
npm i -g pm2 n
# extra Node.js versions for apps (selectable per app; system node is untouched)
export N_PREFIX=/usr/local
for nv in 20 22; do n download $nv >/dev/null 2>&1 || echo "WARN: could not download Node $nv (install later from the panel)"; done

log "WP-CLI"
curl -fsSL -o /usr/local/bin/wp https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
chmod +x /usr/local/bin/wp

log "MariaDB hardening"
systemctl enable --now mariadb
mysql -e "DELETE FROM mysql.user WHERE User='';" || true
mysql -e "DROP DATABASE IF EXISTS test;" || true
mysql -e "FLUSH PRIVILEGES;"

log "phpMyAdmin $PMA_VERSION"
if [ ! -d /usr/share/phpmyadmin ]; then
  cd /tmp
  wget -4 --timeout=30 --tries=3 -q --show-progress "https://files.phpmyadmin.net/phpMyAdmin/${PMA_VERSION}/phpMyAdmin-${PMA_VERSION}-all-languages.tar.gz"
  tar xzf "phpMyAdmin-${PMA_VERSION}-all-languages.tar.gz"
  mv "phpMyAdmin-${PMA_VERSION}-all-languages" /usr/share/phpmyadmin
  rm -f "phpMyAdmin-${PMA_VERSION}-all-languages.tar.gz"
  mkdir -p /usr/share/phpmyadmin/tmp
  SECRET=$(openssl rand -hex 16)
  cat > /usr/share/phpmyadmin/config.inc.php <<EOF
<?php
\$cfg['blowfish_secret'] = '$SECRET';
\$i = 1;
\$cfg['Servers'][\$i]['auth_type'] = 'cookie';
\$cfg['Servers'][\$i]['host'] = 'localhost';
\$cfg['Servers'][\$i]['AllowNoPassword'] = false;
\$cfg['TempDir'] = '/usr/share/phpmyadmin/tmp';
\$cfg['ExecTimeLimit'] = 0;
\$cfg['MemoryLimit'] = '-1';
EOF
  chown -R www-data:www-data /usr/share/phpmyadmin
fi

log "phpMyAdmin automatic login (protected by the HostPanel session)"
PMA_CFG=/usr/share/phpmyadmin/config.inc.php
if [ -f /root/phpmyadmin-admin.txt ]; then PMA_PASS=$(grep -oP 'password: \K\S+' /root/phpmyadmin-admin.txt); fi
[ -n "${PMA_PASS:-}" ] || PMA_PASS=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
mysql -e "CREATE USER IF NOT EXISTS 'pmaadmin'@'localhost' IDENTIFIED BY '$PMA_PASS'; ALTER USER 'pmaadmin'@'localhost' IDENTIFIED BY '$PMA_PASS'; GRANT ALL PRIVILEGES ON *.* TO 'pmaadmin'@'localhost' WITH GRANT OPTION; FLUSH PRIVILEGES;"
echo "user: pmaadmin  password: $PMA_PASS" > /root/phpmyadmin-admin.txt; chmod 600 /root/phpmyadmin-admin.txt
sed -i '/HostPanel auto-login/,$d' $PMA_CFG
cat >> $PMA_CFG <<PHP
// HostPanel auto-login: access is protected by the panel login (nginx auth_request)
\$cfg['Servers'][1]['auth_type'] = 'config';
\$cfg['Servers'][1]['user'] = 'pmaadmin';
\$cfg['Servers'][1]['password'] = '$PMA_PASS';
\$cfg['Servers'][1]['AllowNoPassword'] = false;
PHP
chown -R www-data:www-data /usr/share/phpmyadmin; chmod 640 $PMA_CFG

log "Directories"
mkdir -p $PANEL_DIR/data /var/www /var/www/letsencrypt/.well-known/acme-challenge \
         /var/backups/hostpanel /etc/nginx/hostpanel-sites /etc/hostpanel/ssl
chmod 755 /var/www/letsencrypt

log "Self-signed certificate for the panel (replace from Panel > SSL)"
if [ ! -f /etc/hostpanel/ssl/panel.crt ]; then
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout /etc/hostpanel/ssl/panel.key -out /etc/hostpanel/ssl/panel.crt \
    -subj "/CN=$(hostname -I | awk '{print $1}')"
fi

SERVER_IP_NOW=$(grep -s '^SERVER_IP=' $PANEL_DIR/server/.env | cut -d= -f2 || true)
[ -n "$SERVER_IP_NOW" ] || SERVER_IP_NOW=$(curl -4 -s https://api.ipify.org || hostname -I | awk '{print $1}')

# ------------------------------------------------------------------ DNS (BIND9)
log "DNS server (BIND9)"
apt-get install -y bind9 bind9-utils dns-root-data
mkdir -p /etc/bind/hostpanel && chown root:bind /etc/bind/hostpanel && chmod 775 /etc/bind/hostpanel
cat > /etc/bind/named.conf.options <<'EOF'
options {
    directory "/var/cache/bind";
    recursion no;                 // authoritative only — never an open resolver
    allow-transfer { none; };
    allow-query { any; };
    listen-on { any; };
    listen-on-v6 { any; };
    dnssec-validation auto;
    version "not available";
    minimal-responses yes;
};
EOF
[ -f /etc/bind/named.conf.hostpanel ] || touch /etc/bind/named.conf.hostpanel
grep -q 'named.conf.hostpanel' /etc/bind/named.conf.local || echo 'include "/etc/bind/named.conf.hostpanel";' >> /etc/bind/named.conf.local
named-checkconf
systemctl enable named >/dev/null 2>&1 || true
systemctl restart named

# ------------------------------------------------------------------ Mail (Postfix + Dovecot + OpenDKIM)
log "Mail server (Postfix, Dovecot, OpenDKIM)"
FQDN_INIT="$(hostname -s | tr 'A-Z' 'a-z').localdomain"
debconf-set-selections <<< "postfix postfix/mailname string $FQDN_INIT"
debconf-set-selections <<< "postfix postfix/main_mailer_type string 'Internet Site'"
apt-get install -y postfix dovecot-core dovecot-imapd dovecot-pop3d dovecot-lmtpd opendkim opendkim-tools
getent group vmail >/dev/null || groupadd -g 5000 vmail
id vmail >/dev/null 2>&1 || useradd -u 5000 -g vmail -d /var/vmail -s /usr/sbin/nologin -M vmail
mkdir -p /var/vmail && chown vmail:vmail /var/vmail && chmod 770 /var/vmail
for f in hp_domains hp_mailboxes hp_aliases; do [ -f /etc/postfix/$f ] || touch /etc/postfix/$f; done
[ -f /etc/dovecot/hp_users ] || install -m 640 -o root -g dovecot /dev/null /etc/dovecot/hp_users

# TLS: keep the Let's Encrypt cert if the panel already configured a mail hostname
if [ ! -f /etc/dovecot/conf.d/99-hostpanel-ssl.conf ]; then
  postconf -e "myhostname=$FQDN_INIT" "smtpd_tls_cert_file=/etc/hostpanel/ssl/panel.crt" "smtpd_tls_key_file=/etc/hostpanel/ssl/panel.key"
  printf 'ssl = yes\nssl_cert = </etc/hostpanel/ssl/panel.crt\nssl_key = </etc/hostpanel/ssl/panel.key\n' > /etc/dovecot/conf.d/99-hostpanel-ssl.conf
fi
postconf -e \
  "mydestination=localhost" "inet_protocols=ipv4" "inet_interfaces=all" \
  "virtual_mailbox_domains=texthash:/etc/postfix/hp_domains" \
  "virtual_mailbox_maps=texthash:/etc/postfix/hp_mailboxes" \
  "virtual_alias_maps=texthash:/etc/postfix/hp_aliases" \
  "virtual_transport=lmtp:unix:private/dovecot-lmtp" \
  "smtpd_sasl_type=dovecot" "smtpd_sasl_path=private/auth" "smtpd_sasl_auth_enable=yes" \
  "smtpd_sender_login_maps=texthash:/etc/postfix/hp_mailboxes" \
  "smtpd_tls_security_level=may" "smtp_tls_security_level=may" "smtpd_tls_auth_only=yes" \
  "smtpd_tls_protocols=!SSLv2,!SSLv3,!TLSv1,!TLSv1.1" \
  "smtpd_helo_required=yes" \
  "smtpd_recipient_restrictions=permit_mynetworks,permit_sasl_authenticated,reject_unauth_destination" \
  "message_size_limit=52428800" "mailbox_size_limit=0" "recipient_delimiter=+" \
  "milter_default_action=accept" "milter_protocol=6" \
  "smtpd_milters=inet:127.0.0.1:8891" "non_smtpd_milters=inet:127.0.0.1:8891"
for svc in submission smtps; do
  postconf -M "$svc/inet=$svc inet n - y - - smtpd"
  postconf -P "$svc/inet/syslog_name=postfix/$svc" "$svc/inet/smtpd_sasl_auth_enable=yes" \
    "$svc/inet/smtpd_client_restrictions=permit_sasl_authenticated,reject" \
    "$svc/inet/smtpd_sender_restrictions=reject_sender_login_mismatch" \
    "$svc/inet/smtpd_recipient_restrictions=permit_sasl_authenticated,reject"
done
postconf -P "submission/inet/smtpd_tls_security_level=encrypt" "smtps/inet/smtpd_tls_wrappermode=yes"

# Dovecot: virtual users from /etc/dovecot/hp_users, Maildir in /var/vmail/<domain>/<user>
sed -i 's/^!include auth-system.conf.ext/#!include auth-system.conf.ext/' /etc/dovecot/conf.d/10-auth.conf
cat > /etc/dovecot/conf.d/99-hostpanel.conf <<'EOF'
protocols = imap pop3 lmtp
listen = *
mail_location = maildir:/var/vmail/%d/%n/Maildir
mail_uid = 5000
mail_gid = 5000
first_valid_uid = 5000
last_valid_uid = 5000
disable_plaintext_auth = yes
auth_mechanisms = plain login
passdb {
  driver = passwd-file
  args = scheme=SHA512-CRYPT username_format=%u /etc/dovecot/hp_users
}
userdb {
  driver = passwd-file
  args = username_format=%u /etc/dovecot/hp_users
  default_fields = uid=5000 gid=5000 home=/var/vmail/%d/%n
}
service lmtp {
  unix_listener /var/spool/postfix/private/dovecot-lmtp {
    mode = 0600
    user = postfix
    group = postfix
  }
}
service auth {
  unix_listener /var/spool/postfix/private/auth {
    mode = 0660
    user = postfix
    group = postfix
  }
}
mail_plugins = $mail_plugins quota
protocol imap {
  mail_plugins = $mail_plugins imap_quota
}
protocol lmtp {
  postmaster_address = postmaster@localhost
}
plugin {
  quota = maildir:User quota
  quota_rule = *:storage=1G
  quota_grace = 10%
}
EOF

# OpenDKIM on 127.0.0.1:8891 with per-domain keys (managed by the panel)
mkdir -p /etc/opendkim/keys
[ -f /etc/opendkim/key.table ] || touch /etc/opendkim/key.table
[ -f /etc/opendkim/signing.table ] || touch /etc/opendkim/signing.table
printf '127.0.0.1\nlocalhost\n::1\n' > /etc/opendkim/trusted.hosts
cat > /etc/opendkim.conf <<'EOF'
Syslog                  yes
UMask                   007
Mode                    sv
Canonicalization        relaxed/simple
OversignHeaders         From
UserID                  opendkim
PidFile                 /run/opendkim/opendkim.pid
Socket                  inet:8891@127.0.0.1
KeyTable                file:/etc/opendkim/key.table
SigningTable            refile:/etc/opendkim/signing.table
InternalHosts           /etc/opendkim/trusted.hosts
ExternalIgnoreList      /etc/opendkim/trusted.hosts
TrustAnchorFile         /usr/share/dns/root.key
EOF
if [ -f /etc/default/opendkim ]; then
  sed -i 's|^SOCKET=.*|SOCKET="inet:8891@127.0.0.1"|' /etc/default/opendkim
  grep -q '^SOCKET=' /etc/default/opendkim || echo 'SOCKET="inet:8891@127.0.0.1"' >> /etc/default/opendkim
  [ -x /lib/opendkim/opendkim.service.generate ] && /lib/opendkim/opendkim.service.generate && systemctl daemon-reload || true
fi
chown -R opendkim:opendkim /etc/opendkim
systemctl enable opendkim postfix dovecot >/dev/null 2>&1 || true
systemctl restart opendkim || echo "WARN: opendkim will start once a mail domain is enabled"
systemctl restart dovecot
systemctl restart postfix

# ------------------------------------------------------------------ Webmail (Roundcube)
log "Webmail (Roundcube $RC_VERSION)"
if [ ! -f /usr/share/roundcube/index.php ]; then
  cd /tmp
  wget -4 --timeout=30 --tries=3 -q --show-progress "https://github.com/roundcube/roundcubemail/releases/download/${RC_VERSION}/roundcubemail-${RC_VERSION}-complete.tar.gz" -O rc.tgz
  tar xzf rc.tgz && rm -rf /usr/share/roundcube && mv "roundcubemail-${RC_VERSION}" /usr/share/roundcube && rm -f rc.tgz
  rm -rf /usr/share/roundcube/installer
fi
mkdir -p /var/lib/roundcube/temp /var/lib/roundcube/logs
if [ ! -f /usr/share/roundcube/config/config.inc.php ]; then
  DES=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)
  cat > /usr/share/roundcube/config/config.inc.php <<EOF
<?php
\$config = [];
\$config['db_dsnw'] = 'sqlite:////var/lib/roundcube/roundcube.db?mode=0640';
\$config['imap_host'] = 'localhost:143';
\$config['smtp_host'] = 'tls://localhost:587';
\$config['smtp_user'] = '%u';
\$config['smtp_pass'] = '%p';
\$config['smtp_conn_options'] = ['ssl' => ['verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true]];
\$config['imap_conn_options'] = \$config['smtp_conn_options'];
\$config['temp_dir'] = '/var/lib/roundcube/temp/';
\$config['log_dir'] = '/var/lib/roundcube/logs/';
\$config['des_key'] = '$DES';
\$config['product_name'] = 'Webmail';
\$config['support_url'] = '';
\$config['skin'] = 'elastic';
\$config['plugins'] = ['archive', 'zipdownload'];
\$config['enable_installer'] = false;
\$config['login_autocomplete'] = 2;
\$config['draft_autosave'] = 60;
EOF
fi
chown -R www-data:www-data /var/lib/roundcube
chmod 640 /usr/share/roundcube/config/config.inc.php && chown root:www-data /usr/share/roundcube/config/config.inc.php
[ -f /var/lib/roundcube/roundcube.db ] || runuser -u www-data -- php$DEFAULT_PHP /usr/share/roundcube/bin/initdb.sh --dir=/usr/share/roundcube/SQL || echo "WARN: Roundcube DB init failed"

# ------------------------------------------------------------------ Phase 3 tools
log "FTP server (Pure-FTPd)"
apt-get install -y pure-ftpd
touch /etc/pure-ftpd/pureftpd.passwd && chmod 600 /etc/pure-ftpd/pureftpd.passwd
pure-pw mkdb /etc/pure-ftpd/pureftpd.pdb -f /etc/pure-ftpd/pureftpd.passwd
C=/etc/pure-ftpd/conf
echo /etc/pure-ftpd/pureftpd.pdb > $C/PureDB
echo yes > $C/ChrootEveryone;  echo yes > $C/NoAnonymous;   echo no > $C/PAMAuthentication
echo no  > $C/UnixAuthentication; echo 100 > $C/MinUID;    echo "30000 30100" > $C/PassivePortRange
echo "$SERVER_IP_NOW" > $C/ForcePassiveIP; echo "133 022" > $C/Umask; echo 1 > $C/TLS; echo yes > $C/DontResolve
ln -sf ../conf/PureDB /etc/pure-ftpd/auth/50pure
rm -f /etc/pure-ftpd/auth/65unix /etc/pure-ftpd/auth/70pam
mkdir -p /etc/ssl/private
cat /etc/hostpanel/ssl/panel.key /etc/hostpanel/ssl/panel.crt > /etc/ssl/private/pure-ftpd.pem && chmod 600 /etc/ssl/private/pure-ftpd.pem
systemctl enable pure-ftpd >/dev/null 2>&1 || true
systemctl restart pure-ftpd || echo "WARN: pure-ftpd did not start"

log "Stats, runtimes and databases (GoAccess, Python, Ruby, PostgreSQL, Adminer)"
apt-get install -y goaccess python3-venv python3-pip python3-dev ruby-full ruby-bundler build-essential postgresql postgresql-contrib
systemctl enable --now postgresql >/dev/null 2>&1 || true
mkdir -p /usr/share/adminer /var/lib/hostpanel/reports
if [ ! -f /usr/share/adminer/index.php ] || ! grep -q "$ADMINER_VERSION" /usr/share/adminer/.version 2>/dev/null; then
  wget -4 --timeout=30 --tries=3 -q --show-progress "https://github.com/vrana/adminer/releases/download/v${ADMINER_VERSION}/adminer-${ADMINER_VERSION}.php" -O /usr/share/adminer/index.php.new \
    && mv /usr/share/adminer/index.php.new /usr/share/adminer/index.php && echo "$ADMINER_VERSION" > /usr/share/adminer/.version \
    || echo "WARN: Adminer download failed"
fi
chown -R root:www-data /usr/share/adminer && chmod 640 /usr/share/adminer/index.php 2>/dev/null || true

# http-level files written by the panel (IP blocker, flood protection)
[ -f /etc/nginx/conf.d/0-hp-blocked.conf ] || echo "# Managed by HostPanel IP Blocker" > /etc/nginx/conf.d/0-hp-blocked.conf
[ -f /etc/nginx/conf.d/0-hp-limits.conf ] || touch /etc/nginx/conf.d/0-hp-limits.conf
mkdir -p /etc/nginx/hostpanel-htpasswd && chown root:www-data /etc/nginx/hostpanel-htpasswd && chmod 750 /etc/nginx/hostpanel-htpasswd
mkdir -p /etc/ssh/sshd_config.d

log "Nginx base config"
# IPv6 listeners only when the kernel supports IPv6
if [ -f /proc/net/if_inet6 ]; then L6_80="listen [::]:80 default_server;"; L6_PANEL="listen [::]:$PANEL_PORT ssl http2;"; else L6_80=""; L6_PANEL=""; fi
rm -f /etc/nginx/sites-enabled/default
cat > /etc/nginx/conf.d/00-hostpanel.conf <<'EOF'
include /etc/nginx/hostpanel-sites/*.conf;
client_max_body_size 0;            # no upload size limit (disk space is the limit)
client_body_timeout 3600s;
send_timeout 3600s;
fastcgi_read_timeout 3600s;
fastcgi_buffer_size 64k;           # big headers/cookies (Elementor, WooCommerce) -> no 502
fastcgi_buffers 16 64k;
fastcgi_busy_buffers_size 128k;
proxy_buffer_size 64k;
proxy_buffers 16 64k;
server_tokens off;
EOF

# Port 80 catch-all: ACME challenges for any domain + default page
cat > /etc/nginx/sites-enabled/00-default.conf <<EOF
server {
    listen 80 default_server;
    $L6_80
    server_name _;
    location ^~ /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
    location / { return 404; }
}
EOF

# Panel vhost (HTTPS on PANEL_PORT). Keeps a Let's Encrypt cert set from Panel > SSL.
PANEL_CRT=/etc/hostpanel/ssl/panel.crt; PANEL_KEY=/etc/hostpanel/ssl/panel.key
if [ -f /etc/nginx/sites-enabled/hostpanel.conf ]; then
  OLD_CRT=$(grep -oP 'ssl_certificate\s+\K[^;]+' /etc/nginx/sites-enabled/hostpanel.conf | head -1 || true)
  OLD_KEY=$(grep -oP 'ssl_certificate_key\s+\K[^;]+' /etc/nginx/sites-enabled/hostpanel.conf | head -1 || true)
  if [ -n "$OLD_CRT" ] && [ -f "$OLD_CRT" ] && [ -f "$OLD_KEY" ]; then PANEL_CRT=$OLD_CRT; PANEL_KEY=$OLD_KEY; fi
  OLD_SN=$(grep -oP 'server_name\s+\K[^;]+' /etc/nginx/sites-enabled/hostpanel.conf | head -1 || true)
fi
PANEL_SN=${OLD_SN:-_}
cat > /etc/nginx/sites-enabled/hostpanel.conf <<EOF
server {
    listen $PANEL_PORT ssl http2;
    $L6_PANEL
    server_name $PANEL_SN;
    ssl_certificate     $PANEL_CRT;
    ssl_certificate_key $PANEL_KEY;

    location ^~ /webmail/ {
        alias /usr/share/roundcube/;
        index index.php;
        location ~ ^/webmail/(config|temp|logs|bin|SQL|installer)/ { deny all; }
        location ~ ^/webmail/(.+\.php)\$ {
            alias /usr/share/roundcube/\$1;
            fastcgi_pass unix:/run/php/php$DEFAULT_PHP-fpm.sock;
            include fastcgi_params;
            fastcgi_param SCRIPT_FILENAME /usr/share/roundcube/\$1;
        }
    }

    # phpMyAdmin opens only for someone logged into HostPanel (it may auto-login with a MySQL account)
    location = /hp-auth {
        internal;
        proxy_pass http://127.0.0.1:$API_PORT/api/auth/me;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header Cookie \$http_cookie;
    }
    location @hp_login { return 302 /; }

    location ^~ /phpmyadmin/ {
        auth_request /hp-auth;
        error_page 401 = @hp_login;
        alias /usr/share/phpmyadmin/;
        index index.php;
        location ~ ^/phpmyadmin/(.+\.php)\$ {
            alias /usr/share/phpmyadmin/\$1;
            fastcgi_pass unix:/run/php/php$DEFAULT_PHP-fpm.sock;
            include fastcgi_params;
            fastcgi_param SCRIPT_FILENAME /usr/share/phpmyadmin/\$1;
        }
    }
    location ^~ /dbadmin/ {
        alias /usr/share/adminer/;
        index index.php;
        location ~ ^/dbadmin/(index\.php)?\$ {
            fastcgi_pass unix:/run/php/php$DEFAULT_PHP-fpm.sock;
            include fastcgi_params;
            fastcgi_param SCRIPT_FILENAME /usr/share/adminer/index.php;
        }
    }

    # Web terminal (WebSocket)
    location /api/terminal {
        proxy_pass http://127.0.0.1:$API_PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$http_host;
        proxy_set_header X-Forwarded-Host \$http_host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_read_timeout 1d;
    }
    location / {
        proxy_pass http://127.0.0.1:$API_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 600s;
    }
}
EOF
nginx -t && systemctl reload nginx

log "Panel application"
mkdir -p $PANEL_DIR
rsync -a --delete --exclude node_modules --exclude data "$SRC_DIR/server/" $PANEL_DIR/server/
rsync -a --delete --exclude node_modules "$SRC_DIR/web/" $PANEL_DIR/web/
cd $PANEL_DIR/server && npm install --omit=dev
cd $PANEL_DIR/web && npm install && npm run build

if [ ! -f $PANEL_DIR/server/.env ]; then
  ADMIN_PASS="admin123"
  HASH=$(cd $PANEL_DIR/server && node -e "console.log(require('bcryptjs').hashSync(process.argv[1],12))" "$ADMIN_PASS")
  cat > $PANEL_DIR/server/.env <<EOF
PORT=$API_PORT
ADMIN_USER=admin
ADMIN_HASH=$HASH
JWT_SECRET=$(openssl rand -hex 32)
SERVER_IP=$(curl -4 -s https://api.ipify.org || hostname -I | awk '{print $1}')
DEFAULT_PHP=$DEFAULT_PHP
PANEL_PORT=$PANEL_PORT
EOF
  chmod 600 $PANEL_DIR/server/.env
  echo "$ADMIN_PASS" > /root/hostpanel-admin-password.txt
  chmod 600 /root/hostpanel-admin-password.txt
fi

cat > /etc/systemd/system/hostpanel.service <<EOF
[Unit]
Description=HostPanel API
After=network.target mariadb.service nginx.service

[Service]
WorkingDirectory=$PANEL_DIR/server
ExecStart=/usr/bin/node index.js
Restart=always
User=root
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now hostpanel
systemctl restart hostpanel

log "Certbot renewal hook"
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\nsystemctl reload postfix 2>/dev/null || true\nsystemctl reload dovecot 2>/dev/null || true\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

log "Firewall"
ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow $PANEL_PORT/tcp
ufw allow 53                       # DNS
ufw allow 25,465,587,110,143,993,995/tcp   # Mail
ufw allow 21/tcp; ufw allow 30000:30100/tcp      # FTP (control + passive)
ufw --force enable

IP=$(grep SERVER_IP $PANEL_DIR/server/.env | cut -d= -f2)
echo
echo "=================================================="
echo " NexaCore installed"
echo " URL:      https://$IP:$PANEL_PORT"
echo " User:     admin"
echo " Password: $(cat /root/hostpanel-admin-password.txt)"
echo " (saved in /root/hostpanel-admin-password.txt)"
echo " phpMyAdmin: https://$IP:$PANEL_PORT/phpmyadmin/"
echo " Webmail:    https://$IP:$PANEL_PORT/webmail/"
echo " Adminer:    https://$IP:$PANEL_PORT/dbadmin/"
echo "=================================================="
for s in nginx mariadb named postfix dovecot opendkim pure-ftpd postgresql hostpanel; do
  printf ' %-10s %s\n' "$s" "$(systemctl is-active $s 2>/dev/null || true)"
done
