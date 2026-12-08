# Each of alice's processes, one a line: its pid, its program, its
# proportional memory in KiB and its command line. A process that exits while
# this reads it is left out.
for pid in $(pgrep -u alice); do
  exe=$(readlink "/proc/$pid/exe") || continue
  pss=$(awk '/^Pss:/ { print $2 }' "/proc/$pid/smaps_rollup" 2>/dev/null) || continue
  [ -n "$pss" ] || continue
  args=$(tr '\0\t\n' '   ' <"/proc/$pid/cmdline" 2>/dev/null) || continue
  printf '%s\t%s\t%s\t%s\n' "$pid" "$exe" "$pss" "$args"
done
