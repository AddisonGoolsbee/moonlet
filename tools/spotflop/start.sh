#!/bin/sh
# The spotflop VM runs /app/start.sh and starts it again whenever it exits.
# deploy.sh copies this file there.
set -e
if [ ! -x /opt/node/bin/node ]; then
  f=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | awk '/linux-x64.tar.xz$/{print $2}')
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$f" | tar -xJ -C /opt
  mv /opt/node-v24* /opt/node
fi
echo $$ > /run/moonlet.pid
exec env PATH=/opt/node/bin:$PATH HOST=0.0.0.0 PORT=8080 MOONLET_CURRENT=/app/current \
  node --max-semi-space-size=2 /app/current/run.js
