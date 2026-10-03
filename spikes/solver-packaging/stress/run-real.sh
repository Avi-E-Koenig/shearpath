#!/usr/bin/env bash
# Step 5: the anonymized real-case sample, standard stop rule, with peak memory. Waits for E6 to finish.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/real.log; }
until grep -q " done$" results/e6.log 2>/dev/null; do sleep 20; done
log "real: 20 jobs, early 60,1, cap 300"
node stress.mts --set real --run real-es-300 --limit 300 --early 60,1 --concurrency 5 --mem-sample >> results/real.log 2>&1
log "done"
