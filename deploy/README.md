# Deploying to reels.kiwileaf.online

One Ubuntu 24.04 server (Hetzner CPX31: 4 vCPU / 8 GB is plenty to start) runs everything with Docker:
Caddy (automatic HTTPS) → API server + dashboard → worker, with MongoDB and Redis alongside.

## 1. DNS (GoDaddy)
`kiwileaf.online` → DNS → Add record: **A**, name `reels`, value = the server's IPv4, TTL 600.
Check: `nslookup reels.kiwileaf.online` returns the server IP.

## 2. Server setup (once)
```bash
ssh root@SERVER_IP
apt update && apt -y upgrade
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable
git clone https://github.com/Jatingupta9120/youtube-automation.git /opt/shorts   # private repo: use a deploy key
cd /opt/shorts && git checkout feature/saas
cp .env.production.example .env && nano .env       # fill in every blank
```

## 3. Third-party settings
| Service | Setting |
|---|---|
| Google OAuth client (Web application) | JS origin `https://reels.kiwileaf.online` · redirect URI `https://reels.kiwileaf.online/api/auth/google/callback` |
| Stripe product | "Pro", monthly recurring price → `STRIPE_PRO_PRICE_ID` |
| Stripe webhook | `https://reels.kiwileaf.online/api/billing/webhook`, events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` → signing secret into `STRIPE_WEBHOOK_SECRET` |
| Stripe customer portal | Settings → Billing → Customer portal: enable cancel + update payment method |
| Razorpay API keys | Dashboard → Account & Settings → API Keys → `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` |
| Razorpay price | `RAZORPAY_PRO_AMOUNT_PAISE` (79900 = ₹799) buys `RAZORPAY_PRO_DAYS` (30) of Pro; no plan needed in the dashboard |
| Razorpay webhook (optional backup) | Account & Settings → Webhooks: `https://reels.kiwileaf.online/api/billing/webhook/razorpay`, secret = `RAZORPAY_WEBHOOK_SECRET`, events `payment.captured`, `order.paid` |

Visitors from India (Cloudflare's country header) see Razorpay first; everyone else sees Stripe. Either gateway can be left unset.

## 4. Start
```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f server worker   # Ctrl+C to stop watching
```
Open https://reels.kiwileaf.online — Caddy gets the certificate on first request (needs DNS + ports 80/443).

## 5. Backups (cron)
```bash
crontab -e
15 3 * * * cd /opt/shorts && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1
```
Copy `deploy/backups/` off the server regularly (e.g. to Cloudflare R2 or your laptop).

## Updating
```bash
cd /opt/shorts && git pull && docker compose -f docker-compose.prod.yml up -d --build
```
The worker gets 70 s to finish in-flight renders; anything interrupted is re-queued automatically.

## Useful commands
```bash
docker compose -f docker-compose.prod.yml ps                       # health
docker compose -f docker-compose.prod.yml exec mongo mongosh youtube_automation \
  --eval 'db.users.updateOne({email:"you@x.com"},{$set:{role:"admin"}})'   # make an admin
```
