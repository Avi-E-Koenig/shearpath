#!/usr/bin/env bash
# E3: contention. The same 20 instances (ones that use their full time) at 1, 6 and 10 in parallel, fixed 60 s.
# E2: every instance of both sets with the tuned quiet-period stop (W=60, k=1), 300 s cap, 5 in parallel.
set -u
cd "$(dirname "$0")"
log() { echo "$(date +%T) $*" >> results/e3e2.log; }
E3_IDS="berkey1987/Class_03.2bp_60_1,berkey1987/Class_03.2bp_100_1,berkey1987/Class_05.2bp_40_1,berkey1987/Class_05.2bp_100_1,martello1998/Class_07.2bp_40_6,martello1998/Class_07.2bp_60_1,martello1998/Class_07.2bp_80_1,martello1998/Class_07.2bp_80_6,martello1998/Class_07.2bp_100_1,martello1998/Class_07.2bp_100_6,martello1998/Class_08.2bp_20_1,martello1998/Class_08.2bp_20_6,martello1998/Class_08.2bp_40_1,martello1998/Class_08.2bp_40_6,martello1998/Class_08.2bp_60_1,martello1998/Class_08.2bp_60_6,martello1998/Class_08.2bp_80_1,martello1998/Class_08.2bp_80_6,martello1998/Class_08.2bp_100_1,martello1998/Class_08.2bp_100_6"
for c in 1 6 10; do log "e3: concurrency $c"; node stress.mts --set 3nhr --run e3-c$c --ids "$E3_IDS" --limit 60 --concurrency $c >> results/e3e2.log 2>&1; done
log "e2: 3nhr all 500";  node stress.mts --set 3nhr  --run e2-3nhr  --limit 300 --early 60,1 --concurrency 5 >> results/e3e2.log 2>&1
log "e2: vsbpp all 12"; node stress.mts --set vsbpp --run e2-vsbpp --limit 300 --early 60,1 --concurrency 5 >> results/e3e2.log 2>&1
log "done"
