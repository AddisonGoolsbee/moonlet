#!/bin/sh
# Runs on the spotflop VM once a release is unpacked in /app/releases/<sha>.
# Points /app/current at it and has run.js hand the port over with no gap.
# If the release does not start, this fails and the old one keeps serving.
set -eu
sha=$1
new=/app/releases/$sha
log=/var/log/app.log
export PATH=/opt/node/bin:$PATH

cd "$new"
if [ -d /app/current/node_modules ] && cmp -s package-lock.json /app/current/package-lock.json; then
  cp -al /app/current/node_modules node_modules
else
  npm ci --omit=dev --no-audit --no-fund
fi
cp tools/spotflop/start.sh /app/start.sh
ln -sfn "releases/$sha" /app/current.new
mv -T /app/current.new /app/current

lines=$(wc -l < "$log")
pid=$(cat /run/moonlet.pid 2>/dev/null || true)
if [ -n "$pid" ] && tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q run.js; then
  kill -HUP "$pid"
else
  # Nothing to hand over from yet: this is the first run.js on the VM.
  systemctl restart spotflop-app
fi

for _ in $(seq 240); do
  recent=$(tail -n +"$((lines + 1))" "$log")
  if echo "$recent" | grep -q "\"event\":\"reload-failed\".*\"dir\":\"$new\""; then
    echo "release $sha did not start; the previous one is still serving" >&2
    exit 1
  fi
  if echo "$recent" | grep -q "\"event\":\"serving\".*\"dir\":\"$new\""; then
    ls -dt /app/releases/* | tail -n +4 | xargs -r rm -rf
    find /app -mindepth 1 -maxdepth 1 ! -name releases ! -name current ! -name start.sh -exec rm -rf {} +
    echo "serving $sha"
    exit 0
  fi
  sleep 0.5
done
echo "release $sha did not report serving within 2 minutes" >&2
exit 1
