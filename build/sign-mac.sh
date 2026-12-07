#!/bin/sh
# Signs the built app. With Forge's own local key (~/.forge-signing), macOS keeps
# Forge's permissions (Accessibility, Screen Recording) across updates. Without it,
# it falls back to a throwaway signature, and permissions must be turned on again
# after each update.
set -e
APP="dist/mac-arm64/Tsuki Code.app"
D="$HOME/.forge-signing"
KC="$D/forge-signing.keychain-db"
if [ -f "$KC" ] && [ -f "$D/keychain-password" ] && [ -f "$D/cert.pem" ]; then
  ID=$(openssl x509 -in "$D/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')
  security unlock-keychain -p "$(cat "$D/keychain-password")" "$KC"
  codesign --force --deep --keychain "$KC" --sign "$ID" "$APP"
  echo "signed with Forge's local key"
else
  codesign --force --deep --sign - "$APP"
  echo "signed with a throwaway signature (no local key on this Mac)"
fi
codesign --verify --deep --strict "$APP"
