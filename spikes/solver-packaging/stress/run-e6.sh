#!/usr/bin/env bash
# E6: peak memory per run, sampled once a second from docker stats.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/e6.log; }
log "e6a: vsbpp 12, fixed 300 s"; node stress.mts --set vsbpp --run e6-mem-vsbpp --limit 300 --concurrency 6 --mem-sample >> results/e6.log 2>&1
log "e6b: 3nhr sample 40, early 60,1"; node stress.mts --set 3nhr --run e6-mem-3nhr --sample 40 --limit 300 --early 60,1 --concurrency 5 --mem-sample >> results/e6.log 2>&1
log "done"
