# mpv for the `movie` helper, with `zero-viewport.patch`. Built from the
# flake's locked nixpkgs, so the patch meets the mpv it was written against.
{ mpv-unwrapped }:
mpv-unwrapped.overrideAttrs (old: {
  patches = (old.patches or [ ]) ++ [ ./zero-viewport.patch ];
})
