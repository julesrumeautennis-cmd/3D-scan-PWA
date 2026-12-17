#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v python3 >/dev/null; then
  echo "Install Node 24+ and Python 3 before launching the studio."
  exit 1
fi
if ! command -v blender >/dev/null && [[ -x /Applications/Blender.app/Contents/MacOS/Blender ]]; then
  export BLENDER_EXE="/Applications/Blender.app/Contents/MacOS/Blender"
fi
if [[ ! -d node_modules ]]; then npm ci; fi
node tools/bridge.mjs --open
