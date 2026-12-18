# Runs one desktop's benchmark: every workload, a fresh boot per run.
# Usage: benchmark <desktop> <driver> <output directory> [runs] [only run]
# With an only run, runs that one boot of each workload and no other: crux
# runs each desktop one run at a time, in turn, so no desktop gets all its
# runs in one stretch of the night.
# Writes <output directory>/<desktop>-<workload>-<run>.run.json and each
# run's screenshots. Slack's workloads need BENCH_SLACK_WORKSPACE and
# BENCH_SLACK_COOKIE. `domicile-overview` is Domicile under the `overview`
# workload alone, which no other desktop runs.
desktop=$1
driver=$2
out=$(realpath -m "$3")
runs=${4:-5}
first=${5:-1}
last=${5:-$runs}

# src/summary.ts workloadsOf names the same: keep the two alike.
workloads=(rest web chat-and-web chat-web-and-editor)
case $desktop in
  console) workloads=(rest) ;;
  domicile-overview) workloads=(overview) ;;
esac

mkdir -p "$out"
# The driver keeps each VM's disk and store image under XDG_RUNTIME_DIR, a
# tmpfs too small for a desktop's store; this puts them on disk. Its sockets
# (virtiofsd's, the VNC one) must fit a socket path's ~108 bytes, so the
# directory's name doesn't grow with the desktop's. Never in the results:
# the disk holds the signed-in Slack profile, and the results are uploaded
# even from a canceled job. In a workflow, the runner's own temporary
# directory, which the runner empties between jobs, so a killed run's disk
# doesn't stay; elsewhere beside the output directory.
machines=$(mktemp -d -p "${RUNNER_TEMP:-$(dirname "$(dirname "$out")")}" .m.XXXX)
# The one-time Slack link's directory: outside the results, which are
# uploaded even from a canceled job, and removed however the script ends.
links=$(mktemp -d)
trap 'rm -rf "$links" "$machines"' EXIT

# A log with the sign-in link (and its team ID), a Slack client address's
# team and channel IDs, the Slack workspace's name (its subdomain,
# made of letters, digits and dashes) and the display name in a Slack
# window's title ("<channel> - <name> - Slack") masked, any address's query or fragment,
# any email address,
# and anything shaped
# like a Slack team, user, channel, file or app ID (a capital and 8 or more capitals or
# digits: an all-capitals word too, which costs only readability), and the
# rest of any line that quotes source as JavaScriptCore (Bun's engine)
# does in an error's message ("(evaluating '…')", "(near '…')", "(In
# '…')"), from the error's name or the line's start: an app's bundled code.
mask() {
  local workspace=${BENCH_SLACK_WORKSPACE:-}
  [[ "$workspace" =~ ^[A-Za-z0-9-]+$ ]] || workspace='\x00'
  sed -E -e 's,slack://[^ "'"'"']*,slack://masked,g' \
    -e 's,magic-login[/\\][^ "]*,magic-login/…,g' \
    -e 's,slack:\\/\\/[^ "]*,slack://masked,g' \
    -e 's,app\.slack\.com/client/[^ "'"'"':]*,app.slack.com/client/…,g' \
    -e 's,([A-Za-z][A-Za-z0-9+.-]*:(//|\\/\\/)[^ ?#"'"'"']*)[?#][^ "'"'"']*,\1?…,g' \
    -e 's, - [^"\n]* - Slack, - … - Slack,g' \
    -e "s/xox[a-z]-[^[:space:]\"']+/xox…/g" \
    -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/email…/g' \
    -e 's/(^|[^A-Z0-9])[TUCDGWEBFASRK][A-Z0-9]{8,}([^A-Z0-9]|$)/\1ID…\2/g' \
    -e 's/(^|[^A-Z0-9])[TUCDGWEBFASRK][A-Z0-9]{8,}([^A-Z0-9]|$)/\1ID…\2/g' \
    -e "s/([A-Za-z]*Error: ).*\\((evaluating|near|In) '.*/\\1… (source masked)/" \
    -e "s/^.*\\((evaluating|near|In) '.*/… (source masked)/" \
    -e "s/$workspace/…/Ig"
}

# A workspace the mask can't match would go unmasked: refuse it.
if [ -n "${BENCH_SLACK_WORKSPACE:-}" ] && ! [[ "$BENCH_SLACK_WORKSPACE" =~ ^[A-Za-z0-9-]+$ ]]; then
  echo "BENCH_SLACK_WORKSPACE must be the workspace's subdomain alone (letters, digits and dashes)" >&2
  exit 1
fi

# Slack's sign-in fails here, minutes in, rather than after the rest runs.
# Once per desktop, in its first round: later rounds' calls would fetch
# links they never use.
# A failure skips only Slack's workloads (reported at the end): `rest`
# needs no Slack and still runs.
failed=()
if [ "$first" = 1 ] && [[ " ${workloads[*]} " == *" chat-"* ]]; then
  # Its words, masked, only when it fails: the job log is public, and a
  # line on every success would stamp each desktop's first run's start.
  if ! err=$(slack-magic-link 2>&1 >/dev/null); then
    printf '%s\n' "$err" | mask >&2
    without=()
    for workload in "${workloads[@]}"; do
      if [[ "$workload" == chat-* ]]; then
        failed+=("$desktop-$workload (Slack's sign-in failed)")
      else
        without+=("$workload")
      fi
    done
    workloads=("${without[@]}")
  fi
fi

# On a host with a GPU, BENCH_RENDER_NODE (e.g. /dev/dri/renderD128) is the
# card that virgl draws the VM on. DISPLAY keeps the driver from adding
# -nographic, which would override that -display; nothing opens it.
gpu_env=()
if [ -n "${BENCH_RENDER_NODE:-}" ]; then
  # egl-headless alone, no VNC display: a GPU run takes its screenshots in
  # the session, never with QEMU's screendump, and its QEMU skips the
  # whole-frame readback egl-headless would do on every flush (see
  # qemu-no-headless-readback.patch).
  # No NVIDIA shader disk cache: virgl compiles each desktop's shaders
  # through the host's driver, and a cache kept in the runner's home across
  # runs and nights would spare later runs that work but not the first.
  gpu_env=(DISPLAY=none __GL_SHADER_DISK_CACHE=0 "QEMU_OPTS=-display egl-headless,rendernode=$BENCH_RENDER_NODE")
fi

# Where a run's log shows as it runs: the job's log, except on crux, where a
# night's numbers stay unseen until it is released whole (its launch steps'
# timestamps would show them); there only each run's outcome shows live.
if [ -n "${BENCH_RENDER_NODE:-}" ]; then
  exec {live}>/dev/null
else
  exec {live}>&2
fi

# A failed run is reported at the end, so the other runs still measure.
for workload in "${workloads[@]}"; do
  for run in $(seq "$first" "$last"); do
    name="$desktop-$workload-$run"
    # Where the VM script writes the one-time link it fetches, so the link
    # stays out of the log.
    link="$links/slack-link"
    # On crux not by name: see `live` below.
    if [ -z "${BENCH_RENDER_NODE:-}" ]; then
      echo "=== $name"
    fi
    mkdir -p "$out/$name"
    # A result left from an earlier try must never stand in for this one.
    rm -f "$out/$name.run.json"
    rm -rf "$machines" && mkdir -m 700 "$machines"
    # The run's whole log is kept beside its results too (`log.txt`), so it
    # is signed with them and outlives the job's log: the layout, the GL
    # renderer and the other proof the run prints. Masked before both it
    # and the job log (public) see it: GitHub masks only the secrets' exact
    # strings, not a display name or the workspace in other capitals.
    if ! env "${gpu_env[@]}" XDG_RUNTIME_DIR="$machines" BENCH_SLACK_LINK_FILE="$link" BENCH_WORKLOAD="$workload" BENCH_RUN="$run" \
      BENCH_RESULT="$out/$name.run.json" \
      "$driver/bin/nixos-test-driver" --output_directory "$out/$name" 2>&1 \
      | mask | tee "$out/$name/log.txt" >&"$live"; then
      failed+=("$name")
      # A failed run never counts, so its log may show live, for its cause.
      if [ -n "${BENCH_RENDER_NODE:-}" ]; then
        tail -n 200 "$out/$name/log.txt" >&2
      fi
      # A driver that failed after writing its result (shutting the VM
      # down, say) leaves no result: a failed run never counts.
      rm -f "$out/$name.run.json"
    fi
    rm -rf "$machines" "$link"
  done
done

if [ "${#failed[@]}" -gt 0 ]; then
  echo "failed: ${failed[*]}" >&2
  exit 1
fi
