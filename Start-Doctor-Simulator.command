#!/bin/zsh -l
set -e
cd -- "${0:A:h}/game"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
exec npm run dev -- --port 5176 --open
