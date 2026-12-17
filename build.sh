#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist/icons
cp index.html app.js checkins.js repairs.js words.js word-assessment.js math-input.js school-schedule.js styles.css sw.js manifest.webmanifest _headers dist/
mkdir -p dist/licenses
cp THIRD_PARTY_NOTICES.md dist/
cp licenses/*.txt dist/licenses/
if [ -f LICENSE ]; then cp LICENSE dist/; fi
cp icons/icon-192.png icons/icon-512.png dist/icons/
cp "${STUDY_OS_CONFIG_FILE:-config.js}" dist/config.js
