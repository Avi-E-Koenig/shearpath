#!/usr/bin/env bash
# E1: fixed long limits with improvement timelines, for quality and for tuning the quiet-period stop.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/e1.log; }
mkdir -p results
log "e1a: 3nhr sample 100, 120 s"; node stress.mts --set 3nhr --run e1-3nhr-120 --sample 100 --limit 120 --concurrency 5 >> results/e1.log 2>&1
log "e1b: vsbpp all 12, 300 s";   node stress.mts --set vsbpp --run e1-vsbpp-300 --limit 300 --concurrency 5 >> results/e1.log 2>&1
log "done"
