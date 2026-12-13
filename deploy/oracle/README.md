# Moving the site to Oracle Cloud (Always Free, ARM)

The site keeps its address (reels.kiwileaf.online) and Cloudflare Tunnel: only the
machine changes. No ports are opened on the server.

## 1. Account (you, in the browser)

1. Sign up at https://signup.cloud.oracle.com. A card is needed for verification only.
2. **Home region:** India South (Hyderabad) or India West (Mumbai). It can't be changed later.
3. Optional but recommended: Billing → Upgrade to **Pay As You Go**. Always Free resources
   stay $0, and idle servers are no longer reclaimed. Then Billing → Budgets → create a
   **$1 budget alert**.

## 2. Server (you, in the browser)

Compute → Instances → Create instance:

| Setting | Value |
|---|---|
| Image | Canonical Ubuntu 24.04 |
| Shape | Ampere → VM.Standard.A1.Flex, **4 OCPU, 24 GB memory** |
| Networking | Default VCN, public subnet, assign a public IPv4 address |
| SSH keys | Generate a key pair and **download the private key** |
| Boot volume | 100 GB |

"Out of capacity" is common for free ARM servers: retry later, or try another
availability domain in the same region.

Note the server's **public IP**.

## 3. Prepare the server (from the laptop's WSL terminal)

```bash
chmod 600 ~/oracle.key   # the private key you downloaded (copy it into WSL first)
scp -i ~/oracle.key deploy/oracle/setup.sh ubuntu@<ip>:
ssh -i ~/oracle.key ubuntu@<ip> 'bash setup.sh'
```

It installs Docker, adds swap, downloads the code (asks for a GitHub token while the
repo is private) and schedules nightly database backups.

## 4. Move the site

```bash
bash deploy/oracle/migrate.sh ubuntu@<ip> ~/oracle.key
```

It builds the ARM image on the server first (site still up), then stops the laptop's
copy, copies the database and media across, and starts the server. Downtime: a few
minutes. Roll back any time with `bash deploy/tunnel.sh up` on the laptop.

## Afterwards

- Updates: `ssh ubuntu@<ip> 'cd /opt/shorts && git pull && bash deploy/tunnel.sh up'`
- Logs: `ssh ubuntu@<ip> 'cd /opt/shorts && bash deploy/tunnel.sh logs'`
- YouTube often blocks cloud servers. Uploads always work; for links, add a proxy or keep
  a downloader on a home connection (see the roadmap).
