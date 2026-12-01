# NexaCore

![CI](https://github.com/jeshikoJ/nexacore/actions/workflows/ci.yml/badge.svg)

NexaCore — self-built, admin-only hosting control panel (Node.js + React) for one Ubuntu 22.04 / 24.04 VPS.

## Repository layout

```
server/            Node.js API (Express, runs as systemd service `hostpanel`)
web/               React + Vite UI (black & white theme)
install.sh         Installer / upgrader for Ubuntu 22.04 / 24.04
deploy/aws/        Terraform: EC2 + Elastic IP + security group
deploy/azure/      Terraform: VM + static IP + NSG
deploy/scripts/    remote-deploy.sh (used by GitHub Actions)
.github/workflows/ CI + deploy-aws + deploy-azure
docs/DEPLOY.md     Step-by-step AWS / Azure / GitHub guide
```

## Deploy to AWS or Azure

See **[docs/DEPLOY.md](docs/DEPLOY.md)**. Short version:

```bash
cd deploy/aws        # or deploy/azure
cp terraform.tfvars.example terraform.tfvars   # set admin_cidr to your IP
terraform init && terraform apply
# then push to GitHub and run the "Deploy to AWS/Azure" workflow
```

Default login after a fresh install: `admin` / `admin123` — **change it immediately** (Settings) and enable 2FA (Security).

## Install or upgrade

```bash
# from your PC
scp nexacore.zip root@YOUR_SERVER_IP:/root/

# on the VPS (inside tmux)
cd /root && rm -rf hostpanel && unzip -o nexacore.zip && cd hostpanel
bash install.sh
```

Re-running `install.sh` upgrades in place. It keeps the admin password (`/opt/hostpanel/server/.env`), panel data (`/opt/hostpanel/data/panel.json`), sites, databases, mail and certificates.

- Panel: `https://SERVER_IP:2083`, user `admin`, password `admin123` (change it in Settings)
- phpMyAdmin: `https://SERVER_IP:2083/phpmyadmin/`
- Webmail: `https://SERVER_IP:2083/webmail/`, or `https://<mail hostname>` once set

## Features

| Page | Features |
|---|---|
| Dashboard | Live CPU / RAM / network, disk, files, DB / Mongo / mail / backup disk, services, per-domain disk, top processes, counts |
| Domains | Domains + subdomains, optional www, per-site Linux user + PHP-FPM pool + Nginx vhost, logs |
| DNS / Nameservers | BIND9 authoritative DNS, your own ns1/ns2, zone editor (A, AAAA, CNAME, MX, TXT, NS, SRV, CAA), public DNS check |
| File Manager | Browse, upload (drag & drop), download, edit, new file/folder, rename, copy/cut/paste, delete, chmod, zip, extract (incl. Windows zips), fix permissions, Import .sql to a database, Scan site |
| WordPress Manager | Install, uninstall, backup, restore, update, reset admin password, one-click Login (SSO), **Import database** (browser-compressed, parallel upload, auto table prefix), Scan |
| Node.js / React | Node apps as systemd services (per-site user, own port, env vars, logs), Node versions via `n`, npm install/run, Git deploy, React/static SPA hosting |
| SSL / TLS | Let's Encrypt per domain, all domains, panel hostname (reuses a site's cert), IP certificate; **Auto-SSL** for every new domain; auto-renew |
| Backups | Backup now, daily/weekly schedules with retention, restore, download |
| Email | Mail domains (DKIM/SPF/DMARC auto-added), mailboxes with quota, forwarders, mail hostname cert, Roundcube webmail, port 25 + PTR check |
| MySQL / MariaDB | Databases + users, phpMyAdmin with automatic login (no password prompt) |
| MongoDB | One-click install (8.0, auth on, localhost only), databases, users, mongodump backups |
| PHP Versions | 7.4–8.4, install/remove, per-domain version, php.ini editor |
| Tools (home) | cPanel-style tool grid with General Information + Statistics, "Search Tools (/)" |
| Website Settings | Redirects (path + whole domain), Aliases/parked domains, Directory Privacy, Indexes, Error Pages, Optimize (gzip), Hotlink protection, Leech/flood protection, ModSecurity per domain |
| FTP Accounts | Pure-FTPd virtual users (user@domain), chrooted to a folder, quotas, FTPES (TLS) |
| Disk Usage | Server overview + per-folder drill-down |
| Cron Jobs | Per site user or root, presets, pause/resume, run now, output email |
| Terminal | Root shell in the browser (xterm.js over WebSocket, session + Origin checked) |
| SSH Access | Authorized keys, generate ed25519 key pair, import key, disable password login |
| Git Version Control | Discover repos, clone, pull/deploy, history, switch branch |
| Applications | Node.js, Python (venv + pip) and Ruby (bundler) apps as services; React/static SPA sites |
| Metrics | Visitors, Errors, Bandwidth (daily chart, top pages/referrers, status codes), Raw Access logs, GoAccess report, Resource Usage per site |
| Malware Scanner | Backdoors/web shells, WordPress core + plugin checksums, PHP in uploads/images, SEO-spam URLs, login floods, DB script injection, rogue admins, ClamAV; one-click fixes, quarantine + restore, nightly auto-scan |
| Security | IP Blocker (Nginx + firewall), ModSecurity + OWASP CRS (On / Detection only), Two-factor login (TOTP + recovery codes), API tokens |
| PostgreSQL | Databases, users, grants, pg_dump backups, Adminer at /dbadmin/ |
| Remote MySQL | Allow specific IPs to reach MariaDB on 3306 (users + firewall kept in sync) |
| Dynamic DNS | Secret update URL per hostname (for routers/MikroTik/cron) |

## After installing on a new VPS

1. **SSL → email** → save, then add your first domain. Auto-SSL issues its certificate as soon as DNS points to the server.
2. **Panel on a domain** (instead of the IP): point an A record (e.g. `panel.example.com` or an existing hosted domain) to the server, then **SSL → Panel hostname → Secure panel**. Open `https://<that name>:2083`.
3. **Email**: Email → Mail hostname (e.g. `mail.example.com`) → Secure; ask the VPS provider to set the PTR (reverse DNS) to it.
4. **Malware Scanner → Scan all sites** after migrating sites; keep the nightly auto-scan on.
5. Panel favicon: put any icon at `/opt/hostpanel/web/dist/favicon.png` (and `web/public/favicon.png` to keep it after upgrades).

## Own nameservers (GoDaddy / Hostinger)

1. Panel → **DNS / Nameservers** → set the nameserver domain (e.g. `bpoautoaccept.com`) → Save.
2. At that domain's registrar, register **child nameservers / hostnames**: `ns1` and `ns2` → server IP.
   - GoDaddy: Domain → DNS → Hostnames
   - Hostinger: Domains → Manage → Child nameservers
3. For every hosted domain, set the nameservers to custom `ns1.<base>` and `ns2.<base>`.
4. Wait 1–24 h, then use **Check** on the DNS page.

Both nameservers point to the same VPS. If the server goes down, DNS for every domain goes down with it.

## Email checklist

1. Make sure outbound port 25 is open. Many VPS providers block it until you ask; the Email page tests this.
2. Pick a mail hostname (e.g. `mail.bpoautoaccept.com`), add an A record for it pointing to the server IP, then click **Secure** on the Email page.
3. Ask your provider to set reverse DNS (PTR) for the server IP to that hostname.
4. **Mail domains → Enable** for each domain. DKIM, MX, SPF and DMARC are added automatically when its DNS is hosted here; otherwise copy them to the registrar.
5. Mail clients: IMAP 993 SSL, POP3 995 SSL, SMTP 465 SSL or 587 STARTTLS; username = full email address.

## Server layout

| Path | What |
|---|---|
| `/opt/hostpanel/server` | API (systemd `hostpanel`), logs: `journalctl -u hostpanel -f` |
| `/opt/hostpanel/data/panel.json` | Panel state: domains, DNS zones, mail, settings |
| `/var/www/<domain>/public_html` | Site files (Node apps default to `/var/www/<domain>/app`) |
| `/etc/nginx/hostpanel-sites/` | Vhosts |
| `/etc/bind/hostpanel/` | Zone files (generated) |
| `/var/vmail/<domain>/<user>` | Mailboxes |
| `/etc/opendkim/keys/<domain>` | DKIM keys |
| `/var/backups/hostpanel/` | Backups (`_mongodb` for MongoDB dumps) |
| `/etc/systemd/system/hp-node-<domain>.service` | Node apps (`journalctl -u hp-node-<domain>`) |

## Recovery (run on the server as root)

```bash
node /opt/hostpanel/server/cli.js reset-password admin123   # set admin password (omit it for a random one)
node /opt/hostpanel/server/cli.js disable-2fa      # if you lose your authenticator phone
```

## API

Create a token in Security → API Tokens, then:

```bash
curl -k -H "Authorization: Bearer hp_xxxxxxxx_..." https://SERVER_IP:2083/api/stats
```

## Notes

- PHP pools disable `exec`, `shell_exec`, `system`, `proc_open` and `popen`. Edit `server/lib/system.js` if a plugin needs them.
- DNS: the server is authoritative only (recursion off), so it is not an open resolver.
- Mail: authenticated users can only send as their own address (`reject_sender_login_mismatch`).
- MongoDB 5+ needs a CPU with AVX. The panel checks this before installing.
- ModSecurity is installed from Security → ModSecurity. It starts in Detection-only mode; switch it to On after checking the logs. The packages exist on Ubuntu 24.04 and may be missing on 22.04.
- FTP: open passive ports 30000–30100 in your VPS provider's firewall too, if it has one.
- Phone/tablet: the panel layout is responsive.
