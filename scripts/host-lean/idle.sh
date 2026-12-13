#!/bin/bash
set -eu
echo 20 > /sys/devices/system/cpu/intel_pstate/min_perf_pct
for cpu in {12..21}; do
  base=/sys/devices/system/cpu/cpu$cpu/cpufreq
  echo powersave > "$base/scaling_governor"
  echo balance_performance > "$base/energy_performance_preference"
done
