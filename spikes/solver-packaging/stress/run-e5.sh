#!/usr/bin/env bash
# E5: the proposed large-job tier (W=180 s, k=1, cap 900 s) on the 12 large mixed-size instances.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/e5.log; }
log "e5: vsbpp 12, early 180,1, cap 900"
node stress.mts --set vsbpp --run e5-vsbpp-large --limit 900 --early 180,1 --concurrency 5 >> results/e5.log 2>&1
log "done"
