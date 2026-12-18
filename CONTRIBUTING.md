# Contributing to OrbitDesk

Thanks for helping improve OrbitDesk. Start with a reproducible issue or a small documentation fix. For a larger change, open a feature request first so we can agree on the workflow.

1. Read the [license](LICENSE), including the contribution grant. Fork for the purpose of contributing here and create a short branch from main.
2. Follow the [build instructions](README.md#build-and-test). Use a separate Windows test profile with fictional data. Never attach real backups, access codes, tokens, project paths or customer files.
3. Keep the change focused. For fixes, add a regression test and describe the old behavior. For UI work, include light and dark screenshots. For storage changes, test upgrade and recovery on copies.
4. Run `npm run build` and `npm test`. For desktop behavior, run `npm run test:desktop` on Windows and note any checks you could not run.
5. Open a pull request against main, link the issue and explain the user impact. A maintainer reviews changes before merging. Do not publish a separate build or renamed version.

Be kind and specific. Discuss the work, respect privacy and avoid harassment. The maintainer may remove unsafe or abusive material. See [SECURITY.md](SECURITY.md) for sensitive reports.
