#!/bin/bash
# Creates a local code-signing certificate "UAD Hover Turn Local Signing" in your login keychain.
# Run once. build-app.sh then signs the app with it, so macOS keeps the Accessibility permission
# across rebuilds (with the default ad-hoc signature every rebuild counts as a new app).
# Nothing leaves this Mac. macOS asks for your password once, to trust the certificate for signing.
# Remove it later in Keychain Access (login keychain, "My Certificates").
set -euo pipefail

NAME="UAD Hover Turn Local Signing"
KEYCHAIN="${HOME}/Library/Keychains/login.keychain-db"

if security find-identity -v -p codesigning | grep -q "${NAME}"; then
	echo "Already set up: \"${NAME}\""
	exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

cat > "${TMP}/cert.cfg" <<EOF
[ req ]
distinguished_name = dn
x509_extensions = ext
prompt = no
[ dn ]
CN = ${NAME}
[ ext ]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

# macOS' own LibreSSL (not a Homebrew OpenSSL): its .p12 files import cleanly into the keychain
OPENSSL=/usr/bin/openssl
"${OPENSSL}" req -x509 -newkey rsa:2048 -nodes -days 3650 -sha256 \
	-keyout "${TMP}/key.pem" -out "${TMP}/cert.pem" -config "${TMP}/cert.cfg" >/dev/null 2>&1
"${OPENSSL}" pkcs12 -export -inkey "${TMP}/key.pem" -in "${TMP}/cert.pem" \
	-out "${TMP}/id.p12" -passout pass:uadhover -name "${NAME}" >/dev/null 2>&1

security import "${TMP}/id.p12" -k "${KEYCHAIN}" -P uadhover -T /usr/bin/codesign >/dev/null
echo "Imported the certificate. macOS now asks for your password to trust it for code signing ..."
security add-trusted-cert -r trustRoot -p codeSign -k "${KEYCHAIN}" "${TMP}/cert.pem"

if security find-identity -v -p codesigning | grep -q "${NAME}"; then
	echo "Done: \"${NAME}\" is ready. Now run: npm run build-app"
else
	echo "The certificate was imported but is not trusted for code signing yet."
	echo "Open Keychain Access > login > My Certificates > \"${NAME}\" > Trust > Code Signing: Always Trust."
	exit 1
fi
