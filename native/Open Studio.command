#!/bin/sh
# Keep the terminal available for the local session link and Ctrl+C.
cd "$(dirname "$0")/.." || exit 1
if [ -x .chroma-native/bin/python ]; then
    exec .chroma-native/bin/python native/companion.py "$@"
fi
if command -v python3 >/dev/null 2>&1; then
    exec python3 native/companion.py "$@"
fi
echo 'Install 64-bit Python 3.11 or 3.12, then reopen Open Studio. See docs/NATIVE-PLUGINS.md.'
exit 1
