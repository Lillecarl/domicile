# The rules in `distro/polkit/phone-*.rules`, each asked by
# `phone-rules-test.rules` in Duktape, the JavaScript engine polkit runs them
# in. Duktape reads less JavaScript than Bun, and a rules file it cannot read
# allows nothing.
{ pkgs, ... }:
pkgs.runCommand "polkit-phone-rules" { nativeBuildInputs = [ pkgs.duktape ]; } ''
  cp ${../../polkit}/phone-*.rules .
  substituteInPlace phone-feedback.rules \
    --replace-fail @apps@ "net.example.Phone net.example.Lock"
  echo 'var rules = []; var polkit = {
    Result: { YES: "yes" },
    addRule: function (rule) { rules.push(rule); },
  };' > polkit.js
  duk polkit.js phone-*.rules ${./phone-rules-test.rules}
  touch "$out"
''
