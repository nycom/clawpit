# Working in this repo

The baseline for everyone who changes clawpit. Short on purpose: read it all.

## Git and PRs
- Never commit to `main`. One branch per change: `<type>/<topic>`, type is `feat`, `fix`, `design`, `docs` or `chore`.
- Every change lands through a PR into `main`. Open a PR only on the maintainer's go.
- Merge commits only. Never squash.
- One topic per PR. The description says what changed, why, how it was checked, and what was not checked.
- Commit subjects: `area: what changed`, present tense.

## No tooling trace
Nothing that lands in the repo or on GitHub says how it was written:
- no co-author trailers;
- no "generated with" footers;
- no mention of AI, assistants or agent tooling in commits, PRs, issues, comments or docs;
- no agent-tooling paths (a tool's dot-folder, for example) in committed prose.

## Public repo hygiene
- Run `bash scripts/leak-check.sh` before every push. It must print `leak-check: clean`.
- Never commit local absolute paths, emails, tokens, personal names or scratch files.
- Docs say "the maintainer", never a person's name.

## Docs layout
- `docs/plans/`: plans, named `YYYY-MM-DD-<topic>.md`.
- `docs/decisions/`: locked decisions. Change one only with the maintainer's OK, and record the date.
- `design/`: the mockups.
- Push a plan or spec only after the maintainer approves it.

## Releases
- `plugin/.claude-plugin/plugin.json` and `gauges/.claude-plugin/plugin.json` carry one version number, the same in both. `npm run test:scripts` holds them equal.
- Installs follow `main`, but an installed copy updates only when that number changes: a merge without a bump reaches nobody who already has the plugin, and a new install in between gets newer code under the old number.
- So every PR that changes what ships (anything under `plugin/` or `gauges/` but their tests) bumps the number in both files: the last part for a fix, the middle one for a feature or a drawn change. A PR that changes only docs, tests, scripts or mockups does not.
- Two open PRs that bump to the same number can merge without a conflict. The release job on `main` then fails, because the second one's code would reach nobody under a number already released: bump again in a new PR.
- No `version` in a marketplace entry, here or in nycom/claude-kit: the number in `plugin.json` wins over it.
- CI checks the bump on every PR (`.github/scripts/versions.sh check`), publishes each push to a PR as a prerelease `beta-pr<N>-r<run>`, and on a merge to `main` tags and releases each new number as `clawpit-v<number>` and `clawpit-gauges-v<number>`, each with a `<name>--v<number>` tag beside it on the same commit (only `-v` tags get a release). Closing a PR deletes its betas. Tags before 0.1.0's CI release are `v<number>`.
- A plugin loaded in place from a local folder reads its current files whatever the number says.

## The preview rule
After every visual change, in the same PR:
1. Refresh `design/mockups-all.html`.
2. Run `bash scripts/preview.sh`. It regenerates `design/preview-dark.png` and `design/preview-light.png` with headless Chrome from `design/mockups-all.html?theme=dark` and `?theme=light`.
3. Refresh the Playwright baselines in the same change: `npm run refresh:visual` runs it together with the previews.

Set `CHROME=<path>` if Chrome is not in the default macOS location.

## Design guardrails
The decisions are in [`docs/decisions/`](docs/decisions/). Ask before bending one.
- Fixed app colours from the token table in [`ALIGNMENT.md`](docs/decisions/ALIGNMENT.md), never the active skin ([`LOCKED.md`](docs/decisions/LOCKED.md), "Colours").
- Colour is never the only signal: pair it with a word, an icon or a shape.
- Nothing loops while idle. The one exception: a failed or needs-you alert pulses for up to 10 minutes of idle (a need counts from its arrival when that is later), then goes still ([`LOCKED.md`](docs/decisions/LOCKED.md), "Failed chip"; needs you since 2026-12-14).
- Stepped loops only, 0 eased loops ([`ANIMATION-LIMIT.md`](docs/decisions/ANIMATION-LIMIT.md)).
- Walkers: 3, or 2 while someone needs you.
- Reduced motion turns every animation and transition off.
- SVG icons. No glyphs as icons.
- Never `dimColor` on AbovePrompt buttons: dim buttons fold into the "…" menu.

## Quality gate, before asking for review
- Tests green: `claude plugin test plugin`, `claude plugin validate plugin`, `claude plugin test gauges`, `claude plugin validate gauges`, `npm run test:visual` and `npm run test:scripts`.
- The gauges plugin (`gauges/`) carries byte copies of the panel's files: after changing any of them, run `bash scripts/sync-gauges.sh` (CI fails until the copies match).
- Off macOS, `npm run test:visual` skips the `@shot` screenshot tests (their baselines are macOS renders) and runs the structural ones.
- No new type errors: `bash scripts/type-baseline.sh check plugin` and `check gauges` pass. A fix shrinks the list: rerun with `write`. The lists hold for the Claude Code that CI pins; under another version `check` only shows the differences (CI sets `TYPE_BASELINE_STRICT=1`, which fails then).
- The leak check is clean.
- The previews are refreshed if anything visual changed.
- The version number is bumped if what ships changed ("Releases").
- Every unverified item is listed in the PR.

## How to work
- Keep changes small and in scope.
- Write the test first for logic.
- Ask instead of guessing on a design question.
- Never push to, or open a PR on, any other repo (upstream forks included) without the maintainer's OK.
