import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const plain = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, '')

// a session at 99.1k of 1M, warm cache, both rate-limit windows, $1.91, on a dirty main
const NOW = Date.UTC(2026, 11, 2, 20, 0)

const fakeSession = (on: On, captured: string[]) => {
  on('clock.now', () => ({ value: NOW }))
  on('session.usage', () => ({ value: {
    startedAt: 0,
    context: { tokens: 99_100, window: 1_000_000, percent: 9.9 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 52, resetsAt: new Date(NOW + 41 * 60_000).toISOString() },
      { kind: 'seven_day', percentUsed: 12, resetsAt: new Date(NOW + 4 * 86_400_000 - 120_000).toISOString() },
    ],
    cost: { usd: 1.912 },
    promptCache: { isWarm: true, expiresAt: NOW + 30 * 60_000, ttl: '1h' },
  } }))
  on('session.cwd', () => ({ value: '/Users/me/repos/my-project' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('process.run', (_, e) => {
    const isRemote = e.argv.includes('remote')
    return { value: {
      exitCode: 0, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
      stdout: isRemote ? 'origin\n' : '# branch.head main\n# branch.ab +0 -0\n1 .M N... 100644 100644 100644 a b f.ts\n',
    } }
  })
  on('ui.render', { component: 'StatusLine' }, (_, e) => {
    captured.push(plain(e.props.text ?? ''))
    return { type: 'Box', props: {}, children: [] } as never
  })
}

const PROPS = { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 160 }

test('default: every segment on one line', async ($, on) => {
  const out: string[] = []
  fakeSession(on, out)
  await $.ui.render({ plugin: 'glance-statusline', component: 'StatusLine', props: PROPS } as never)
  expect(out.at(-1)).toMatch(/^Opus 5\.5 \| my-project:main\* \| ⧉ 99\.1k\/1M \(9%\) \| ⧗ \d\d:\d\d \| 41m 52% · 4d 12% \| \$1\.91$/)
})

test('segments hidden and two lines', { options: { layout: 'two-lines', show_cost: false, show_cache: false, show_branch: false } }, async ($, on) => {
  const out: string[] = []
  fakeSession(on, out)
  await $.ui.render({ plugin: 'glance-statusline', component: 'StatusLine', props: PROPS } as never)
  expect(out.at(-1)).toBe('Opus 5.5 | my-project\n⧉ 99.1k/1M (9%) | 41m 52% · 4d 12%')
})

test('model hidden', { options: { show_model: false } }, async ($, on) => {
  const out: string[] = []
  fakeSession(on, out)
  await $.ui.render({ plugin: 'glance-statusline', component: 'StatusLine', props: PROPS } as never)
  expect(out.at(-1)).toMatch(/^my-project:main\* \| ⧉/)
})
