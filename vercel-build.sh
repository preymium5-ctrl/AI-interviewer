#!/bin/sh
# Builds the static site for Vercel: the page, styles, avatar and the server address.
set -e
rm -rf dist
mkdir -p dist
cp -r static dist/static
cp static/index.html dist/index.html
printf 'window.LINGO_API = "%s";\n' "$LINGO_API_URL" > dist/static/config.js
echo "Lingo server: ${LINGO_API_URL:-(not set)}"
