#!/bin/bash
# Builds "UAD Hover & Turn.app" (menu bar app for hover & turn).
#   helper/build-app.sh                        build into helper/build/
#   helper/build-app.sh --install              ... and copy to /Applications, then start it
#   helper/build-app.sh --notarize             ... signed with Developer ID, notarized by Apple, stapled
#   helper/build-app.sh --notarize --install   both
#   ARCHS="arm64 x86_64" helper/build-app.sh   universal build (Apple Silicon + Intel), used for releases
#
# Signing identity, first match wins:
#   1. $CODESIGN_IDENTITY
#   2. "Developer ID Application: ..."  (Apple Developer Program; needed for --notarize)
#   3. "UAD Hover Turn Local Signing"   (helper/make-signing-cert.sh, this Mac only)
#   4. "Apple Development: ..."         (Xcode with an Apple ID)
#   5. ad-hoc: works, but macOS forgets the Accessibility permission after every rebuild
#
# Notarization credentials, either:
#   - a keychain profile (default name "uad-hover-notary", or $NOTARY_PROFILE), created once with
#       xcrun notarytool store-credentials uad-hover-notary --apple-id <you> --team-id <TEAMID>
#   - or an App Store Connect API key (CI): $NOTARY_KEY_PATH (.p8), $NOTARY_KEY_ID, $NOTARY_ISSUER
#
# Needs the Xcode command line tools (installed with Homebrew; otherwise: xcode-select --install).
# Plain ASCII on purpose: macOS bash 3.2 can misread non-ASCII characters next to variables.
set -euo pipefail
cd "$(dirname "$0")"

INSTALL=0
NOTARIZE=0
for ARG in "$@"; do
	case "${ARG}" in
	--install) INSTALL=1 ;;
	--notarize) NOTARIZE=1 ;;
	*)
		echo "Unknown option: ${ARG} (use --install and/or --notarize)"
		exit 1
		;;
	esac
done

APP="build/UAD Hover & Turn.app"
ARCHS="${ARCHS:-$(uname -m)}" # this Mac's architecture unless set
EXE="${APP}/Contents/MacOS/UADHoverTurn"

if ! command -v swiftc >/dev/null 2>&1; then
	echo "swiftc not found. Install the Xcode command line tools: xcode-select --install"
	exit 1
fi

# ---------------------------------------------------------------- build the bundle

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

# ---------------------------------------------------------------- sign

IDENTITY="${CODESIGN_IDENTITY:-}"
IDS="$(security find-identity -v -p codesigning 2>/dev/null || true)"
pick() { grep -o "\"$1[^\"]*\"" <<< "${IDS}" | head -n 1 | tr -d '"' || true; }
if [[ -z "${IDENTITY}" ]]; then IDENTITY="$(pick "Developer ID Application: ")"; fi
if [[ -z "${IDENTITY}" ]]; then IDENTITY="$(pick "UAD Hover Turn Local Signing")"; fi
if [[ -z "${IDENTITY}" ]]; then IDENTITY="$(pick "Apple Development: ")"; fi

if [[ ${NOTARIZE} -eq 1 && "${IDENTITY}" != "Developer ID Application:"* ]]; then
	echo "--notarize needs a \"Developer ID Application\" certificate in your keychain."
	echo "Create it in Xcode > Settings > Accounts > Manage Certificates > + > Developer ID Application."
	exit 1
fi

if [[ "${IDENTITY}" == "Developer ID Application:"* ]]; then
	# hardened runtime + secure timestamp: required for notarization. The app needs no entitlements:
	# posting mouse events (Accessibility) and a localhost listener are allowed outside the sandbox.
	echo "Signing with: ${IDENTITY} (hardened runtime)"
	codesign --force --options runtime --timestamp --sign "${IDENTITY}" "${APP}"
elif [[ -n "${IDENTITY}" ]]; then
	echo "Signing with: ${IDENTITY}"
	codesign --force --sign "${IDENTITY}" "${APP}"
else
	echo "Signing ad-hoc. Tip: run helper/make-signing-cert.sh once, so the Accessibility"
	echo "permission survives rebuilds."
	codesign --force --sign - "${APP}"
fi
codesign --verify --strict "${APP}"

# ---------------------------------------------------------------- notarize

if [[ ${NOTARIZE} -eq 1 ]]; then
	if [[ -n "${NOTARY_KEY_PATH:-}" ]]; then
		AUTH=(--key "${NOTARY_KEY_PATH}" --key-id "${NOTARY_KEY_ID:?set NOTARY_KEY_ID}" --issuer "${NOTARY_ISSUER:?set NOTARY_ISSUER}")
	else
		AUTH=(--keychain-profile "${NOTARY_PROFILE:-uad-hover-notary}")
	fi
	ZIP="build/notarize-upload.zip"
	rm -f "${ZIP}"
	ditto -c -k --keepParent "${APP}" "${ZIP}"
	echo "Sending to Apple for notarization (usually 1-5 minutes) ..."
	OUT="$(xcrun notarytool submit "${ZIP}" "${AUTH[@]}" --wait 2>&1 || true)"
	echo "${OUT}"
	rm -f "${ZIP}"
	if ! grep -q "status: Accepted" <<< "${OUT}"; then
		SUBMISSION="$(grep -m 1 -o 'id: [0-9a-fA-F-]*' <<< "${OUT}" | cut -d ' ' -f 2 || true)"
		if [[ -n "${SUBMISSION}" ]]; then
			echo "Apple's log for this submission:"
			xcrun notarytool log "${SUBMISSION}" "${AUTH[@]}" || true
		fi
		echo "Notarization failed (see above)."
		exit 1
	fi
	xcrun stapler staple "${APP}"
	xcrun stapler validate "${APP}"
	spctl --assess --type execute --verbose "${APP}"
	echo "Notarized and stapled."
fi

echo "Built: helper/${APP}"

# ---------------------------------------------------------------- install

if [[ ${INSTALL} -eq 1 ]]; then
	DEST="/Applications/UAD Hover & Turn.app"
	osascript -e 'quit app "UAD Hover & Turn"' >/dev/null 2>&1 || true
	pkill -x UADHoverTurn >/dev/null 2>&1 || true
	sleep 1
	rm -rf "${DEST}"
	cp -R "${APP}" "${DEST}"
	touch "${DEST}" # makes Finder pick up the new icon
	echo "Installed: ${DEST}"
	open "${DEST}"
	echo "Look for the dial icon in the menu bar."
	echo "If the app was signed differently before, macOS asks for the Accessibility permission again:"
	echo "remove the old entry in System Settings > Privacy & Security > Accessibility and allow it again."
fi
