---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox now counts `CLASSPATH`, `GEM_HOME`, `GEM_PATH`, `BUNDLE_GEMFILE` and `BUNDLE_PATH` in a started program's environment as running code, like `PYTHONPATH`, `NODE_PATH` and `PERL5LIB` already were: each tells a runtime (the JVM, RubyGems, Bundler) where to load code from, so setting one for a child reaches code a package's policy must grant.
