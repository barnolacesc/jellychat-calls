#!/bin/sh
set -eu
update-ca-certificates
for db in /home/pwuser/.pki/nssdb /home/pwuser/.local/share/pki/nssdb; do
    install -d -o pwuser "$db"
    runuser -u pwuser -- certutil -N -d "sql:$db" --empty-password
    runuser -u pwuser -- certutil -A -d "sql:$db" -n 'JellyChat isolated lab CA' -t 'C,,' -i /usr/local/share/ca-certificates/jellychat-lab.crt
done

mkdir -p /etc/firefox/policies
cat > /etc/firefox/policies/policies.json <<'EOF'
{
  "policies": {
    "Certificates": {
      "ImportEnterpriseRoots": true,
      "Install": [
        "/usr/local/share/ca-certificates/jellychat-lab.crt"
      ]
    }
  }
}
EOF
chmod 644 /etc/firefox/policies/policies.json

for ff_bin in /ms-playwright/firefox-*/firefox/firefox /ms-playwright/firefox-*/firefox-bin; do
    [ -e "$ff_bin" ] || continue
    ff_dist="$(dirname "$ff_bin")/distribution"
    mkdir -p "$ff_dist"
    cp /etc/firefox/policies/policies.json "$ff_dist/policies.json"
    chmod 644 "$ff_dist/policies.json"
done

work=$(mktemp -d)
chmod 755 "$work"
cd "$work"
cp /lab-src/package.json /lab-src/package-lock.json /lab-src/*.mjs .
npm ci --ignore-scripts --no-fund
install -m 600 -o pwuser /lab-test-users.json credentials.json

if [ -d /lab-screenshots ]; then
    export JELLYCHAT_SCREENSHOT_DIR=/lab-screenshots
else
    mkdir -p "$work/screenshots"
    chown pwuser "$work/screenshots"
    export JELLYCHAT_SCREENSHOT_DIR="$work/screenshots"
fi

export JELLYCHAT_LAB_CA_CERT=/usr/local/share/ca-certificates/jellychat-lab.crt
export NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/jellychat-lab.crt
exec runuser -u pwuser -- node calls.mjs
