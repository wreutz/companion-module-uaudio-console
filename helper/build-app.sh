#!/bin/bash
# Builds "UAD Hover & Turn.app" (menu bar app for hover & turn).
#   helper/build-app.sh             build into helper/build/
#   helper/build-app.sh --install   build and copy to /Applications, then start it
#   ARCHS="arm64 x86_64" helper/build-app.sh   universal build (Apple Silicon + Intel), used for releases
# Needs the Xcode command line tools (installed with Homebrew; otherwise: xcode-select --install).
# Plain ASCII on purpose: macOS bash 3.2 can misread non-ASCII characters next to variables.
set -euo pipefail
cd "$(dirname "$0")"

APP="build/UAD Hover & Turn.app"
ARCHS="${ARCHS:-$(uname -m)}"   # this Mac's architecture unless set
EXE="${APP}/Contents/MacOS/UADHoverTurn"

if ! command -v swiftc >/dev/null 2>&1; then
	echo "swiftc not found. Install the Xcode command line tools: xcode-select --install"
	exit 1
fi

rm -rf "${APP}"
mkdir -p "${APP}/Contents/MacOS" "${APP}/Contents/Resources"
cp app/Info.plist "${APP}/Contents/Info.plist"

# app icon: made from the PNG sizes with Apple's iconutil; the prebuilt .icns is the fallback
if ! iconutil -c icns app/icon/AppIcon.iconset -o "${APP}/Contents/Resources/AppIcon.icns" 2>/dev/null; then
	cp app/icon/AppIcon.icns "${APP}/Contents/Resources/AppIcon.icns"
fi

SLICES=()
for ARCH in ${ARCHS}; do
	echo "Compiling for ${ARCH} ..."
	swiftc -O -swift-version 5 -target "${ARCH}-apple-macos11.0" -o "build/UADHoverTurn-${ARCH}" app/main.swift
	SLICES+=("build/UADHoverTurn-${ARCH}")
done
if [[ ${#SLICES[@]} -gt 1 ]]; then
	lipo -create -output "${EXE}" "${SLICES[@]}"
else
	cp "${SLICES[0]}" "${EXE}"
fi
rm -f "${SLICES[@]}"

# Signature. A stable identity keeps the Accessibility permission across rebuilds:
#   1. $CODESIGN_IDENTITY if set
#   2. "UAD Hover Turn Local Signing" (created by helper/make-signing-cert.sh)
#   3. an "Apple Development" identity (Xcode with an Apple ID)
#   4. otherwise ad-hoc: works, but macOS forgets the permission after every rebuild
IDENTITY="${CODESIGN_IDENTITY:-}"
IDS="$(security find-identity -v -p codesigning 2>/dev/null || true)"
if [[ -z "${IDENTITY}" ]] && grep -q "UAD Hover Turn Local Signing" <<< "${IDS}"; then
	IDENTITY="UAD Hover Turn Local Signing"
fi
if [[ -z "${IDENTITY}" ]]; then
	IDENTITY="$(grep -o '"Apple Development: [^"]*"' <<< "${IDS}" | head -n 1 | tr -d '"' || true)"
fi
if [[ -n "${IDENTITY}" ]]; then
	echo "Signing with: ${IDENTITY}"
	codesign --force --sign "${IDENTITY}" "${APP}"
else
	echo "Signing ad-hoc. Tip: run helper/make-signing-cert.sh once, so the Accessibility"
	echo "permission survives rebuilds."
	codesign --force --sign - "${APP}"
fi
echo "Built: helper/${APP}"

if [[ "${1:-}" == "--install" ]]; then
	DEST="/Applications/UAD Hover & Turn.app"
	osascript -e 'quit app "UAD Hover & Turn"' >/dev/null 2>&1 || true
	pkill -x UADHoverTurn >/dev/null 2>&1 || true
	sleep 1
	rm -rf "${DEST}"
	cp -R "${APP}" "${DEST}"
	touch "${DEST}"   # makes Finder pick up the new icon
	echo "Installed: ${DEST}"
	open "${DEST}"
	echo "Look for the dial icon in the menu bar."
	echo "After a rebuild macOS may ask for the Accessibility permission again (the signature changed):"
	echo "remove the old entry in System Settings > Privacy & Security > Accessibility and allow it again."
fi
