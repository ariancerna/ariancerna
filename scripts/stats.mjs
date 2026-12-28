// Draws the GitHub statistics cards shown in README.md and README.es.md.
// Usage: GITHUB_TOKEN=... node scripts/stats.mjs
// Only public data is requested, so private repositories never appear.

import { mkdir, readFile, writeFile } from 'node:fs/promises'

const LOGIN = 'ariancerna'
const WEEKS = 26
const TOP_LANGUAGES = 6
const OUT = new URL('../assets/stats/', import.meta.url)
const FONT = new URL('../assets/fonts/geist-subset.woff2', import.meta.url)

const THEMES = {
  dark: { surface: '#131312', line: '#30302c', track: '#272724', ink: '#f2f0ea', muted: '#aaa79e', accent: '#ff5c35' },
  light: { surface: '#ffffff', line: '#dcdad3', track: '#eceae4', ink: '#1a1a18', muted: '#65625b', accent: '#e0441c' },
}

// The suffix goes in the file name: activity-dark.svg, activity-es-dark.svg.
const LOCALES = [
  {
    suffix: '',
    code: 'en-US',
    contributions: 'contributions, last year',
    merged: 'merged PRs',
    repos: 'public repos',
    weekly: 'Per week, last 6 months',
    languages: 'Most used languages',
    share: (n) => `Share of the code in ${n} public repos`,
    activityLabel: (c, p, r, m) =>
      `${c} contributions in the last year, ${p} merged pull requests, ${r} public repositories. Busiest week of the last six months: ${m} contributions.`,
  },
  {
    suffix: '-es',
    code: 'es-PE',
    contributions: 'contribuciones, último año',
    merged: 'PR fusionados',
    repos: 'repos públicos',
    weekly: 'Por semana, últimos 6 meses',
    languages: 'Lenguajes más usados',
    share: (n) => `Porcentaje del código en ${n} repos públicos`,
    activityLabel: (c, p, r, m) =>
      `${c} contribuciones en el último año, ${p} pull requests fusionados, ${r} repositorios públicos. Semana con más actividad de los últimos seis meses: ${m} contribuciones.`,
  },
]

const W = 420
const H = 236
const PAD = 22

const QUERY = `query ($login: String!, $after: String) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    pullRequests(states: MERGED) { totalCount }
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { languages(first: 50) { edges { size node { name } } } }
    }
  }
}`

async function request(after) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN, after } }),
  })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${await res.text()}`)
  const { data, errors } = await res.json()
  if (errors) throw new Error(JSON.stringify(errors))
  return data.user
}

async function loadStats() {
  const user = await request(null)
  const repos = [...user.repositories.nodes]
  let page = user.repositories.pageInfo
  while (page.hasNextPage) {
    const next = await request(page.endCursor)
    repos.push(...next.repositories.nodes)
    page = next.repositories.pageInfo
  }

  const bytes = new Map()
  for (const repo of repos) {
    for (const { size, node } of repo.languages.edges) bytes.set(node.name, (bytes.get(node.name) ?? 0) + size)
  }
  const total = [...bytes.values()].reduce((a, b) => a + b, 0)
  const languages = [...bytes]
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_LANGUAGES)
    .map(([name, size]) => ({ name, share: size / total }))

  // The last week is still in progress and would look like a drop, so it is left out.
  const calendar = user.contributionsCollection.contributionCalendar
  const weeks = calendar.weeks.slice(0, -1).slice(-WEEKS).map(({ contributionDays: days }) => ({
    start: days[0].date,
    count: days.reduce((sum, day) => sum + day.contributionCount, 0),
  }))

  return {
    contributions: calendar.totalContributions,
    mergedPullRequests: user.pullRequests.totalCount,
    repositories: user.repositories.totalCount,
    languages,
    weeks,
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const month = (date, code) =>
  new Date(`${date}T00:00:00Z`).toLocaleString(code, { month: 'short', timeZone: 'UTC' }).replace('.', '')

function card(theme, font, label, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
<style>
@font-face { font-family: Geist; font-weight: 400 600; src: url(data:font/woff2;base64,${font}) format('woff2'); }
text { font-family: Geist, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 13px; fill: ${theme.muted}; }
.ink { fill: ${theme.ink}; }
.title { font-size: 14px; font-weight: 600; fill: ${theme.ink}; }
.big { font-size: 34px; font-weight: 600; letter-spacing: -0.02em; fill: ${theme.ink}; }
.num { font-variant-numeric: tabular-nums; }
</style>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="${theme.surface}" stroke="${theme.line}"/>
${body}
</svg>
`
}

function activityCard(stats, theme, font, locale) {
  const num = (n) => n.toLocaleString(locale.code)
  const figures = [
    [stats.contributions, locale.contributions, PAD],
    [stats.mergedPullRequests, locale.merged, 206],
    [stats.repositories, locale.repos, 312],
  ]
  const parts = figures.map(([value, label, x]) =>
    `<text class="big" x="${x}" y="52">${num(value)}</text><text x="${x}" y="74">${label}</text>`)

  const top = 116
  const base = 196
  const step = (W - PAD * 2 + 3) / stats.weeks.length
  const width = step - 3
  const max = Math.max(1, ...stats.weeks.map((w) => w.count))
  const peak = stats.weeks.findIndex((w) => w.count === max)

  parts.push(`<text x="${PAD}" y="102">${locale.weekly}</text>`)
  parts.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${base + 0.5}" y2="${base + 0.5}" stroke="${theme.line}"/>`)

  let lastMonth = month(stats.weeks[0].start, locale.code)
  stats.weeks.forEach((week, i) => {
    const x = PAD + i * step
    if (week.count > 0) {
      const h = Math.max(2, (week.count / max) * (base - top))
      const r = Math.min(3, h)
      const y = base - h
      parts.push(`<path d="M${x.toFixed(1)} ${base}V${(y + r).toFixed(1)}q0 ${-r} ${r} ${-r}h${(width - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}V${base}z" fill="${theme.accent}"/>`)
    }
    if (i === peak) {
      const right = i > stats.weeks.length / 2
      parts.push(`<text class="ink num" x="${(right ? x - 6 : x + width + 6).toFixed(1)}" y="${top + 10}" text-anchor="${right ? 'end' : 'start'}">${num(max)}</text>`)
    }
    const name = month(week.start, locale.code)
    if (name !== lastMonth) {
      parts.push(`<text x="${x.toFixed(1)}" y="${base + 20}">${name}</text>`)
      lastMonth = name
    }
  })

  const label = locale.activityLabel(num(stats.contributions), num(stats.mergedPullRequests), num(stats.repositories), num(max))
  return card(theme, font, label, parts.join('\n'))
}

function languagesCard(stats, theme, font, locale) {
  const barX = 128
  const barW = W - PAD - 52 - barX
  const max = stats.languages[0].share
  const parts = [`<text class="title" x="${PAD}" y="36">${locale.languages}</text>`]
  stats.languages.forEach(({ name, share }, i) => {
    const y = 66 + i * 23
    const w = Math.max(4, (share / max) * barW)
    parts.push(
      `<text class="ink" x="${PAD}" y="${y}">${esc(name)}</text>`,
      `<path d="M${barX} ${y - 9}h${(w - 3).toFixed(1)}q3 0 3 3v4q0 3 -3 3h${(3 - w).toFixed(1)}z" fill="${theme.accent}"/>`,
      `<text class="num" x="${W - PAD}" y="${y}" text-anchor="end">${(share * 100).toFixed(1)}%</text>`,
    )
  })
  parts.push(`<text x="${PAD}" y="${H - 20}">${locale.share(stats.repositories)}</text>`)
  const label = `${locale.languages}: ${stats.languages.map((l) => `${l.name} ${(l.share * 100).toFixed(1)}%`).join(', ')}.`
  return card(theme, font, label, parts.join('\n'))
}

if (!process.env.GITHUB_TOKEN) throw new Error('Set GITHUB_TOKEN to run this script.')

const stats = await loadStats()
const font = (await readFile(FONT)).toString('base64')
await mkdir(OUT, { recursive: true })
for (const [name, theme] of Object.entries(THEMES)) {
  for (const locale of LOCALES) {
    const file = (card) => new URL(`${card}${locale.suffix}-${name}.svg`, OUT)
    await writeFile(file('activity'), activityCard(stats, theme, font, locale))
    await writeFile(file('languages'), languagesCard(stats, theme, font, locale))
  }
}
console.log(`${stats.contributions} contributions, ${stats.mergedPullRequests} merged PRs, ${stats.repositories} repos, ${stats.languages.map((l) => l.name).join(', ')}`)
