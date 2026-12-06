#!/bin/bash
# Copy the code, state and secrets to the server and restart it. Run from the repo root.
set -euo pipefail
. deploy/aws.env
SSH="ssh -i $HOME/.ssh/myana-deploy.pem -o ConnectTimeout=20"
HOST=ec2-user@$ORIGIN_DNS

rsync -az --delete -e "$SSH" --exclude node_modules --exclude .git --exclude .env --exclude .myana --exclude test --exclude deploy/aws.env ./ $HOST:/opt/myana/
rsync -az --ignore-existing -e "$SSH" --exclude ens-delegate.json --exclude last-search.json --exclude tmp .myana/ $HOST:/var/lib/myana/

grep -q '^MYANA_OPERATOR_PASSWORD=' .env || echo "MYANA_OPERATOR_PASSWORD=$(openssl rand -hex 12)" >> .env
{
  grep -E '^(HEDERA_ACCOUNT_ID|HEDERA_PRIVATE_KEY|HEDERA_NETWORK|GEMINI_API_KEY|GEMINI_MODEL|MYANA_OPERATOR_PASSWORD)=' .env
  node -e 'const k=JSON.parse(require("fs").readFileSync(".myana/ens-delegate.json","utf8"));process.stdout.write("AGENT_PRIVATE_KEY="+(k.privateKey??k.key)+"\n")'
  echo "MYANA_HOME=/var/lib/myana"
  echo "MYANA_PUBLIC_URL=$PUBLIC_URL"
} | $SSH $HOST 'umask 077; cat > /opt/myana/.env'

$SSH $HOST 'set -euo pipefail
sudo systemctl stop myana 2>/dev/null || true
cd /opt/myana
if ! npm ci --omit=dev --no-audit --no-fund; then echo "npm ci failed; service left stopped" >&2; exit 1; fi
sudo tee /etc/systemd/system/myana.service >/dev/null <<UNIT
[Unit]
Description=myana
After=network-online.target
[Service]
User=ec2-user
WorkingDirectory=/opt/myana
ExecStart=/opt/myana/bin/myana serve --http 8080 --host 0.0.0.0
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q myana
sudo systemctl restart myana
for i in $(seq 1 30); do
  if curl -fs -m 3 localhost:8080/healthz; then echo; exit 0; fi
  sleep 1
done
echo "health check failed after 30 s" >&2
sudo journalctl -u myana -n 30 --no-pager >&2
exit 1'
echo "live at $PUBLIC_URL"
