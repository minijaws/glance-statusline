// glance-statusline: the status line under the prompt and the subagent rows.
//
// Status line: model+effort | dir:branch | ⧉ context | ⧗ cache expiry | rate limits | cost
// Subagent row: name modeleffort · label | ⧉ context | elapsed [status]
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

const R = '\u001b[0m'
const DIM = '\u001b[2m'
const EFFORT: Record<string, string> = { low: 'l', medium: 'm', high: 'h', xhigh: 'xh', max: 'max' }

// The main conversation's model and effort, from its latest request. Kept in
// $.state so a reload of the plugin doesn't blank them.
const mainAtom = atom({ plugin: 'glance-statusline', key: 'main' } as const, null)
// Turns the main conversation started; requests outside them (forks,
// classifiers, summaries) don't change the model shown.
const turnsAtom = atom({ plugin: 'glance-statusline', key: 'mainTurns' } as const, [])

// --- formatting ---

const fmt = (n: number): string => { // k/M, one decimal only when needed
  if (n < 1000) return String(Math.floor(n))
  const [v, u] = n >= 1_000_000 ? [n / 1_000_000, 'M'] : [n / 1000, 'k']
  const t = Math.floor(v * 10) / 10
  return (Number.isInteger(t) ? String(t) : t.toFixed(1)) + u
}

const RED = '\u001b[31m'
const YELLOW = '\u001b[33m'
const GREEN = '\u001b[32m'

// green < warn% <= yellow < alert% <= red; set from the plugin's options
let warnAt = 60
let alertAt = 80
const pressure = (p: number): string => (p >= alertAt ? RED : p >= warnAt ? YELLOW : GREEN)

const effortTag = (e: string | number | undefined): string =>
  e === undefined ? '' : typeof e === 'number' ? fmt(e) : EFFORT[e] ?? e

const hhmm = (ms: number): string => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// seconds -> "3d" / "2h14m" / "47m"; rounded up, so it never claims a window resets sooner than it does
const remaining = (s: number): string => {
  if (s <= 0) return '<1m'
  const m = Math.floor((s + 59) / 60)
  if (m >= 1440) return `${Math.floor((m + 1439) / 1440)}d`
  if (m >= 60) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
  return `${m}m`
}

// seconds -> "1h5m" / "3m" / "12s"
const elapsed = (s: number): string =>
  s >= 3600 ? `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
  : s >= 60 ? `${Math.floor(s / 60)}m`
  : `${s}s`

// claude-opus-5-5 -> Opus 5.5; anything else passes through
const displayName = (id: string): string => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id)
  if (!m || !m[1] || !m[2]) return id
  return `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}`
}

// claude-haiku-5-5 -> haiku
const family = (id: string | undefined): string => (id ?? '').replace(/^claude-/, '').split('-')[0] ?? ''

// `git status --porcelain=v2 --branch` -> ":main*+>" with git-prompt.sh's markers:
// * unstaged, + staged, > ahead, < behind, <> diverged; "" when detached
const branchSuffix = (out: string): string => {
  let head = '', ahead = false, behind = false, staged = false, unstaged = false
  for (const line of out.split('\n')) {
    const f = line.split(' ')
    if (f[0] === '#' && f[1] === 'branch.head') head = f[2] ?? ''
    else if (f[0] === '#' && f[1] === 'branch.ab') { ahead = f[2] !== '+0'; behind = f[3] !== '-0' }
    else if (f[0] === '1' || f[0] === '2' || f[0] === 'u') {
      const xy = f[1] ?? '..'
      if (xy[0] !== '.') staged = true
      if (xy[1] !== '.') unstaged = true
    }
  }
  if (head === '' || head === '(detached)') return ''
  return `:${head}${unstaged ? '*' : ''}${staged ? '+' : ''}${ahead && behind ? '<>' : ahead ? '>' : behind ? '<' : ''}`
}

let cacheTimers: { cancel(): void }[] = []

export const register: Register = (on, options) => {
  const opt = (key: string): boolean => options[key] !== false
  const show = {
    model: opt('show_model'), branch: opt('show_branch'), context: opt('show_context'),
    cache: opt('show_cache'), limits: opt('show_rate_limits'), cost: opt('show_cost'),
    subagentRows: opt('subagent_rows'),
  }
  const twoLines = options.layout === 'two-lines'
  warnAt = typeof options.warn_percent === 'number' ? options.warn_percent : 60
  alertAt = typeof options.alert_percent === 'number' ? options.alert_percent : 80

  // --- keeping the line current ---

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, turnsAtom, t => [...t, e.turnId].slice(-20))
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && (await read($, turnsAtom)).includes(e.turnId)) {
      const cur = await read($, mainAtom)
      if (cur?.model !== e.model || cur?.effort !== e.effort) {
        await update($, mainAtom, () => ({ model: e.model, effort: e.effort }))
        $.ui.invalidate('ui.render')
      }
    }
    return yield* next(e)
  })

  // context, rate limits, cost or cache changed; re-arm the cache timers so the
  // ⧗ segment turns yellow 5 minutes out and "cold" on time
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('promptCache')) {
      for (const t of cacheTimers) t.cancel()
      cacheTimers = []
      const at = e.promptCache?.expiresAt
      if (at !== undefined) {
        const left = at - (await $.clock.now())
        for (const ms of [left - 300_000, left + 500]) {
          if (ms > 0) cacheTimers.push($.clock.after(ms, () => $.ui.invalidate('ui.render')))
        }
      }
    }
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // a tool may have changed the working tree; refresh the git markers
  on('tool.call', ($, e, next) => {
    const result = next(e)
    result.then(() => $.ui.invalidate('ui.render'), () => {})
    return result
  })

  // --- status line ---

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const [usage, cwd, now, main] = await Promise.all([
      $.session.usage(), $.session.cwd(), $.clock.now(), read($, mainAtom),
    ])

    // model + effort as a dim suffix, no separator (Opus 5.5h); the effort is
    // known from the first request on
    const eff = effortTag(main?.effort)
    const model = displayName(main?.model ?? (await $.session.model())) + (eff ? `${DIM}${eff}${R}` : '')

    // dir:branch, branch only for repos with a remote so a fresh `git init` stays quiet;
    // -uno skips the untracked scan, --no-optional-locks keeps off the index lock
    const dir = cwd.split('/').filter(Boolean).pop() ?? cwd
    let branch = ''
    const remote = show.branch ? await $.process.run(['git', '-C', cwd, 'remote']).catch(() => undefined) : undefined
    if (remote?.exitCode === 0 && remote.stdout.trim()) {
      const st = await $.process
        .run(['git', '-C', cwd, '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-uno'])
        .catch(() => undefined)
      if (st?.exitCode === 0) branch = branchSuffix(st.stdout)
    }

    const c = usage.context
    const pct = Math.floor(c.percent ?? 0)
    const ctx = `${pressure(pct)}⧉ ${fmt(c.tokens ?? 0)}${c.window > 0 ? `/${fmt(c.window)} (${pct}%)` : ''}${R}`

    // wall-clock time the main conversation's prompt cache goes cold
    let cache = ''
    const pc = usage.promptCache
    if (pc?.expiresAt !== undefined) {
      const left = pc.isWarm ? pc.expiresAt - now : 0
      const v = left <= 0 ? `${RED}cold`
        : `${left <= 300_000 ? YELLOW : GREEN}${hhmm(pc.expiresAt)}`
      cache = ` ${DIM}|${R} ${DIM}⧗${R} ${v}${R}`
    }

    // rate-limit windows, each labelled with its time to reset
    const windows = [['five_hour', '5h'], ['seven_day', '7d']] as const
    const limits = windows.flatMap(([kind, label]) => {
      const w = usage.rateLimits.find(r => r.kind === kind)
      if (!w) return []
      const p = Math.floor(w.percentUsed)
      const l = w.resetsAt ? remaining(Math.floor((Date.parse(w.resetsAt) - now) / 1000)) : label
      return [`${pressure(p)}${l} ${p}%${R}`]
    })
    const rl = limits.length ? ` ${DIM}|${R} ${limits.join(` ${DIM}·${R} `)}` : ''

    // session cost (API-equivalent estimate)
    const cost = usage.cost ? ` ${DIM}|${R} ${DIM}$${usage.cost.usd.toFixed(2)}${R}` : ''

    // each gauge segment opens with its own " | " separator; strip it off the first on a row
    const sep = ` ${DIM}|${R} `
    const head = [show.model ? model : '', dir + (show.branch ? branch : '')].filter(Boolean).join(sep)
    const gauges = [show.context ? sep + ctx : '', show.cache ? cache : '', show.limits ? rl : '', show.cost ? cost : ''].join('')
    const text = twoLines ? `${head}\n${gauges.slice(sep.length)}` : head + gauges
    return next({ ...e, props: { ...e.props, text } })
  })

  // --- subagent rows: each agent's own model, context and elapsed time ---

  on('ui.render', { component: 'AgentRow' }, async ($, e, next) => {
    if (!show.subagentRows) return next(e)
    const a = e.props
    const now = await $.clock.now()

    const fam = family(a.model)
    const eff = effortTag(a.effort)
    const who = a.name ?? a.type ?? 'agent'
    const me = fam + eff === '' ? '' : ` ${DIM}${fam}${R}${eff}`

    const size = a.contextWindowSize ?? 0
    const pct = size > 0 ? Math.floor((a.tokenCount * 100) / size) : null
    const ctx = pct === null ? `⧉ ${fmt(a.tokenCount)}`
      : `${pressure(pct)}⧉ ${fmt(a.tokenCount)}/${fmt(size)} (${pct}%)${R}`

    const age = elapsed(Math.max(0, Math.floor((now - a.startTime) / 1000)))
    const st = a.status === 'running' ? '' : ` ${DIM}[${a.status}]${R}`

    // leave room for the fixed segments (~40 cols) before truncating the label
    const room = Math.max((a.columns ?? 100) - who.length - (fam + eff).length - 41, 10)
    const first = (a.label || a.description).split('\n')[0] ?? ''
    const label = first.length > room ? first.slice(0, room - 1) + '…' : first

    const body = `${who}${me} ${DIM}·${R} ${label} ${DIM}|${R} ${ctx} ${DIM}| ${age}${R}${st}`
    return next({ ...e, props: { ...a, body } })
  })
}
