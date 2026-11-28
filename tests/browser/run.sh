#!/bin/sh
set -eu

export JELLYCHAT_LAB_CA_CERT=/usr/local/share/ca-certificates/jellychat-lab.crt
export NODE_EXTRA_CA_CERTS="$JELLYCHAT_LAB_CA_CERT"
export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
for db in /home/pwuser/.pki/nssdb /home/pwuser/.local/share/pki/nssdb; do
    mkdir -p "$db"
    certutil -N -d "sql:$db" --empty-password
    certutil -A -d "sql:$db" -n 'JellyChat isolated lab CA' -t 'C,,' -i "$JELLYCHAT_LAB_CA_CERT"
done

work=$(mktemp -d)
cd "$work"
# The launcher pipes the synthetic credentials into this unprivileged runner.
(umask 077; cat > credentials.json)
test -s credentials.json
cp /lab-src/package.json /lab-src/package-lock.json /lab-src/*.mjs .
npm ci --ignore-scripts --no-fund

if [ -d /lab-screenshots ]; then
    export JELLYCHAT_SCREENSHOT_DIR=/lab-screenshots
else
    mkdir -p "$work/screenshots"
    export JELLYCHAT_SCREENSHOT_DIR="$work/screenshots"
fi

exec node calls.mjs
