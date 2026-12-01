# Deploy NexaCore on AWS and Azure

NexaCore manages a whole Ubuntu server (nginx, PHP, MariaDB, DNS, mail, systemd), so it runs on a **VM** (EC2 / Azure VM), not in a container or App Service.

Minimum: Ubuntu 22.04/24.04, 2 vCPU, 4 GB RAM (2 GB works), 40 GB disk.

## 1. Push to GitHub

```bash
cd nexacore
git init -b main
git add .
git commit -m "Initial commit: NexaCore"
git remote add origin https://github.com/jeshikoJ/nexacore.git
git push -u origin main
```

Create the empty repo `nexacore` on GitHub first (no README/license).

## 2. Create the server

### AWS (EC2)
Prereqs: Terraform, AWS CLI configured (`aws configure`), an SSH key (`ssh-keygen -t ed25519`).

```bash
cd deploy/aws
cp terraform.tfvars.example terraform.tfvars   # edit admin_cidr = "<your-ip>/32"
terraform init
terraform apply
```
Outputs the Elastic IP, SSH command and panel URL. SSH user: `ubuntu`.

### Azure (VM)
Prereqs: Terraform, Azure CLI (`az login`).

```bash
cd deploy/azure
cp terraform.tfvars.example terraform.tfvars   # edit admin_cidr
terraform init
terraform apply
```
SSH user: `azureuser`.

Optional flags in `terraform.tfvars`: `enable_dns`, `enable_mail`, `enable_ftp` (open those ports). Only your `admin_cidr` can reach SSH (22) and the panel (2083).

## 3. Install the panel

Option A — from your PC:
```bash
scp -r . ubuntu@SERVER_IP:/tmp/nexacore     # azureuser@ on Azure
ssh ubuntu@SERVER_IP "sudo bash /tmp/nexacore/install.sh"
```

Option B — GitHub Actions (recommended). Repo → Settings → Secrets and variables → Actions:

| Secret | AWS workflow | Azure workflow |
|---|---|---|
| Host | `AWS_HOST` (Elastic IP) | `AZURE_HOST` (public IP) |
| User | `AWS_SSH_USER` = `ubuntu` | `AZURE_SSH_USER` = `azureuser` |
| Private key | `AWS_SSH_KEY` | `AZURE_SSH_KEY` |

Then Actions → **Deploy to AWS** (or **Azure**) → Run workflow. Pushing a tag like `v1.0.0` triggers both deploy workflows.

**Heads-up:** the Terraform setup limits SSH (22) to `admin_cidr`, and GitHub-hosted runners use changing IPs, so the workflow cannot connect. Either (a) temporarily set `admin_cidr = "0.0.0.0/0"` while deploying, then tighten it again, (b) use a self-hosted runner on a machine with an allowed IP, or (c) use Option A from your own PC.

Re-running = upgrade in place; password, sites and data are kept.

## 4. First login

`https://SERVER_IP:2083` → user `admin`, password `admin123`.
1. Settings → change the password (min 10 characters).
2. Security → enable two-factor login.
3. SSL → set email, add a domain, point its A record to the server IP.
4. Optional: point `panel.yourdomain.com` at the server, then SSL → Panel hostname → Secure panel.

## Cloud gotchas
- **Port 25 (mail)** is blocked outbound on both AWS and Azure by default. Request removal (AWS form / Azure support) before enabling mail.
- **PTR / reverse DNS** for mail: set on the Elastic IP (AWS) or public IP (Azure).
- **DNS server (BIND)** needs `enable_dns = true` (TCP+UDP 53) and child nameservers at your registrar.
- Use a static IP (Terraform already does) so DNS never changes after a reboot.
- The panel ships a root web terminal: keep 2083 restricted to your IP and 2FA on.
- Cost control: `terraform destroy` removes everything.
