# glance-statusline

A [Claude Code](https://claude.com/claude-code) plugin that draws the status line
under the prompt and the subagent rows below it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install glance-statusline --marketplace minijaws/glance-statusline
```

Answer `y` to add the marketplace, then pick a scope (user, to have it in every
session). From a shell:

```bash
claude plugin install glance-statusline --marketplace minijaws/glance-statusline
```

It needs no `statusLine` command in `settings.json`; if you have one, the plugin
draws over it. Requires `git` for the branch segment.

## Status line

```
Opus 5.5h | my-project:main* | ⧉ 50k/200k (25%) | ⧗ 22:05 | 2h14m 31% · 3d 12% | $1.84
```

| Segment | Meaning |
|---|---|
| Model + effort | Effort as `l` `m` `h` `xh` `max`, dimmed, no separator. Taken from the main conversation's latest request, so it appears after the first one and reflects a one-turn raise such as `ultrathink` |
| `dir:branch` | Working directory, plus the branch only when the repo has a remote (hidden when detached). Markers as in git's prompt: `*` unstaged, `+` staged, `>` ahead, `<` behind, `<>` diverged. Untracked files aren't checked, to keep it fast in big repos |
| `⧉` context used / window (pct) | Green < 60% ≤ yellow < 80% ≤ red |
| `⧗` time the prompt cache goes cold | Main conversation only. Yellow in the last 5 minutes, red `cold` once expired. Hidden until the first response, or if the provider doesn't report caching |
| Rate-limit windows, labelled with time to reset | 5-hour and 7-day windows; omitted when not reported |
| Session cost | API-equivalent estimate |

## Subagent rows

Each agent in the list below the prompt shows its **own** context, not the main
conversation's:

```
Explore haikul · Searching the repo for statusline handl… | ⧉ 143.2k/200k (71%) | 3m
```

Name (or agent type), model family (dimmed) and effort (same letters, or a token
budget like `16k`), progress label (truncated to fit), context tokens/window with
the same colour thresholds, elapsed time, and `[completed]` / `[failed]` once an
agent stops.

## Developing

The plugin is one hooks module, `hooks/register.ts`. To run a local checkout:

```bash
claude --plugin-dir /path/to/glance-statusline
```

`claude plugin validate .` checks it; once Claude Code has loaded the plugin it
writes the API types to `.claude-plugin/types/`, and `npx tsc -p .` type-checks
against them.

## License

MIT — see [LICENSE](LICENSE).
