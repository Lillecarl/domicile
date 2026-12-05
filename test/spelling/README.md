# @domicile-desktop/test-spelling

Fails on British spellings anywhere in the repository: prose, comments,
identifiers and filenames. See [AGENTS.md](/AGENTS.md#american-english-everywhere).

```sh
bun run turbo test:shell --filter=@domicile-desktop/test-spelling
```

- Its `test:shell` runs in `turbo test`.
- Never cached: it reads every tracked file.
- Patches check added lines and metadata. Hunk preimages retain upstream's
  required bytes, as an external API contract does.
