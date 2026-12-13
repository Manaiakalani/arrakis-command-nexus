#!/usr/bin/env bash
# Host-specific Ultra 7 155H / standard-lean policy. Never restart a container.
set -euo pipefail
[[ $(cat /sys/devices/system/cpu/online) == 0-21 ]]
[[ $(cat /sys/devices/system/cpu/cpu1/topology/thread_siblings_list) == 1-2 ]]
state=/run/dune-lean-boost
pstate=/sys/devices/system/cpu/intel_pstate
warm=0
for pair in survival_1:1-4,6,8 overmap:6-9 arrakeen:0,5 harko_village:10-11; do
  name=dune-awakening-${pair%:*}-1
  desired=${pair#*:}
  info=$(docker inspect -f '{{.State.Running}} {{.State.StartedAt}} {{.HostConfig.CpusetCpus}}' "$name" 2>/dev/null) || continue
  read -r running started actual <<< "$info"
  [[ $running == true ]] || continue
  if [[ $actual != "$desired" ]]; then
    docker update --cpuset-cpus="$desired" "$name"
  fi
  if [[ $name == dune-awakening-survival_1-1 ]] && (( $(date +%s) - $(date -d "$started" +%s) < 210 )); then
    warm=1
  fi
done
# Leave normal boost untouched except during map warm-up. Restore only our cap.
if (( warm )) && [[ $(cat "$pstate/max_perf_pct") == 100 && $(cat "$pstate/min_perf_pct") -le 80 ]]; then
  touch "$state"
  echo 80 > "$pstate/max_perf_pct"
elif (( ! warm )) && [[ -e $state ]]; then
  if [[ $(cat "$pstate/max_perf_pct") == 80 ]]; then
    echo 100 > "$pstate/max_perf_pct"
  fi
  rm -f "$state"
fi
