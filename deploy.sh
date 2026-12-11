#!/usr/bin/env bash
# Copies the start page to the Pi and recreates the nginx container "startseite" (port 8000).
# The app list is edited on the page itself (gear button) and kept in /opt/startseite/config/apps.json;
# html/apps.json is only the list a fresh installation starts with.
set -euo pipefail
PI=${PI:-pi@192.168.60.106}
cd "$(dirname "$0")"
ssh "$PI" 'sudo mkdir -p /opt/startseite/config/.tmp && sudo chown pi:pi /opt/startseite'
rsync -a --delete html nginx.conf "$PI:/opt/startseite/"
ssh "$PI" 'set -e
  cd /opt/startseite
  sudo test -e config/apps.json || sudo cp html/apps.json config/apps.json
  sudo chown -R 101:101 config   # the nginx user in the container writes it
  docker rm -f startseite >/dev/null 2>&1 || true
  docker run -d --name startseite --restart unless-stopped --network host \
    -v /opt/startseite/nginx.conf:/etc/nginx/conf.d/default.conf:ro \
    -v /opt/startseite/html:/usr/share/nginx/html:ro \
    -v /opt/startseite/config:/data nginx:alpine >/dev/null'
sleep 2
curl -sf -o /dev/null "http://${PI#*@}:8000/config/apps.json" && echo "Startseite: http://${PI#*@}:8000/"
