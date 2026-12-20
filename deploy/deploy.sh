#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

ssh -o BatchMode=yes ventra 'mkdir -p ~/www/weather/api'
rsync -av --delete --exclude 'api/' --exclude '.htaccess' web/ ventra:~/www/weather/
scp -q public/.htaccess ventra:~/www/weather/.htaccess
scp -q public/api/ecowitt.php ventra:~/www/weather/api/ecowitt.php
echo "Deployed 4D Time-Machine weather app to ~/www/weather/ cleanly."
