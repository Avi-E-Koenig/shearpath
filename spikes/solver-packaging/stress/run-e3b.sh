#!/usr/bin/env bash
# E3b: contention on hard instances. 10 variable-sized instances, fixed 60 s, one at a time and then 10 at once.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/e3e2.log; }
until grep -q " done$" results/e3e2.log; do sleep 20; done
IDS="cintra2008/gcut1d.txt,cintra2008/gcut2d.txt,cintra2008/gcut3d.txt,cintra2008/gcut4d.txt,cintra2008/gcut5d.txt,cintra2008/gcut6d.txt,cintra2008/gcut7d.txt,cintra2008/gcut8d.txt,cintra2008/gcut9d.txt,cintra2008/gcut10d.txt"
log "e3b: vsbpp 10, concurrency 1";  node stress.mts --set vsbpp --run e3b-c1  --ids "$IDS" --limit 60 --concurrency 1  >> results/e3e2.log 2>&1
log "e3b: vsbpp 10, concurrency 10"; node stress.mts --set vsbpp --run e3b-c10 --ids "$IDS" --limit 60 --concurrency 10 >> results/e3e2.log 2>&1
log "e3b done"
