#!/bin/zsh
set -e
cd -- "${0:A:h}"
exec /usr/bin/env node scripts/background.js install
