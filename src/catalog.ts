import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CATALOG_FILENAME = 'CATALOG.md'
export const CATALOG_GENERATOR_VERSION = 5

const EXCLUDED_WORKFLOW_SKILLS = new Set([
  'poteto-mode',
  'poteto-help',
  'setup-pstack'
])

export type PlaybookEntry = {
  slug: string
  summary: string
  relPath: string
}

export type SkillSummary = {
  name: string
  description: string
  firstSentence: string
  relPath: string
}

export type CatalogMetaInput = {
  version: string
  sha: string
}

export type CatalogStatus = {
  path: string
  exists: boolean
  upToDate: boolean
  lineCount: number
  content: string
}

export function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/')
}

export function parseFrontmatter(markdown: string): {
  meta: Record<string, string>
  body: string
} {
  const normalized = markdown.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized.trim() }
  }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) {
    return { meta: {}, body: normalized.trim() }
  }
  const fmRaw = normalized.slice(4, end)
  const body = normalized.slice(end + 5).trim()
  const meta: Record<string, string> = {}

  let currentKey: string | null = null
  for (const line of fmRaw.split('\n')) {
    const match = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line)
    if (match) {
      currentKey = match[1]
      const rawVal = match[2].trim()
      if (rawVal === '>' || rawVal === '>-' || rawVal === '|' || rawVal === '|-') {
        meta[currentKey] = ''
      } else {
        meta[currentKey] = rawVal.replace(/^["']|["']$/g, '').trim()
      }
    } else if (currentKey && /^\s+/.test(line)) {
      const part = line.trim()
      meta[currentKey] = meta[currentKey] ? `${meta[currentKey]} ${part}` : part
    }
  }
  return { meta, body }
}

export function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  const match = /^(.+?[.!?])(?:\s+|$)/.exec(clean)
  return match ? match[1] : clean
}

function extractPlaybookSummary(markdown: string, fallback: string): string {
  const lines = markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))

  if (lines.length === 0) return fallback
  const firstLine = lines[0].replace(/\*\*/g, '').replace(/^\d+\.\s+/, '').trim()
  const secondLine = (lines[1] ?? '').replace(/\*\*/g, '').replace(/^\d+\.\s+/, '').trim()

  // If the opening line is a very short motto (< 55 chars) and the next line isn't a bullet/heading, pair them.
  let candidate = firstLine
  if (candidate.length < 55 && secondLine && !secondLine.startsWith('-') && !secondLine.startsWith('|')) {
    candidate = `${candidate} ${firstSentence(secondLine)}`
  } else {
    // Keep up to the first two sentences if the first is short (e.g. "You own the contract. The structure changes.")
    const s1 = firstSentence(candidate)
    if (s1.length < 55 && candidate.length > s1.length + 1) {
      const rest = candidate.slice(s1.length).trim()
      const s2 = firstSentence(rest)
      candidate = s2 ? `${s1} ${s2}` : s1
    } else {
      candidate = s1
    }
  }

  return candidate.replace(/\s+/g, ' ').trim() || fallback
}

export function scanPlaybooks(libraryDir: string): PlaybookEntry[] {
  const playbooksDir = join(libraryDir, 'skills', 'poteto-mode', 'playbooks')
  if (!existsSync(playbooksDir)) return []

  return readdirSync(playbooksDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const slug = f.slice(0, -3)
      const raw = readFileSync(join(playbooksDir, f), 'utf8')
      return {
        slug,
        summary: extractPlaybookSummary(raw, slug),
        relPath: `skills/poteto-mode/playbooks/${f}`
      }
    })
}

export function scanWorkflowSkills(libraryDir: string): SkillSummary[] {
  const skillsDir = join(libraryDir, 'skills')
  if (!existsSync(skillsDir)) return []

  const results: SkillSummary[] = []
  for (const name of readdirSync(skillsDir).sort()) {
    if (name.startsWith('principle-') || EXCLUDED_WORKFLOW_SKILLS.has(name)) continue
    const skillPath = join(skillsDir, name, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    const { meta } = parseFrontmatter(readFileSync(skillPath, 'utf8'))
    const description = (meta.description ?? '').replace(/\s+/g, ' ').trim()
    results.push({
      name,
      description,
      firstSentence: firstSentence(description) || name,
      relPath: `skills/${name}/SKILL.md`
    })
  }
  return results
}

export function scanPrinciples(libraryDir: string): SkillSummary[] {
  const skillsDir = join(libraryDir, 'skills')
  if (!existsSync(skillsDir)) return []

  const results: SkillSummary[] = []
  for (const name of readdirSync(skillsDir).sort()) {
    if (!name.startsWith('principle-')) continue
    const skillPath = join(skillsDir, name, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    const { meta } = parseFrontmatter(readFileSync(skillPath, 'utf8'))
    const description = (meta.description ?? '').replace(/\s+/g, ' ').trim()
    results.push({
      name,
      description,
      firstSentence: firstSentence(description) || name,
      relPath: `skills/${name}/SKILL.md`
    })
  }
  return results
}

/**
 * Extracts live `Close calls:` bullets from upstream `skills/poteto-help/SKILL.md`.
 * Skips blank lines between the heading and the first list item.
 */
export function extractCloseCalls(libraryDir: string): string[] {
  const helpFile = join(libraryDir, 'skills', 'poteto-help', 'SKILL.md')
  if (!existsSync(helpFile)) return []

  const lines = readFileSync(helpFile, 'utf8').replace(/\r\n/g, '\n').split('\n')
  const headingIdx = lines.findIndex((line) => /^Close calls:\s*$/i.test(line.trim()))
  if (headingIdx === -1) return []

  let i = headingIdx + 1
  while (i < lines.length && lines[i].trim() === '') {
    i++
  }

  const bullets: string[] = []
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    if (!trimmed.startsWith('- ')) break
    bullets.push(trimmed)
    i++
  }
  return bullets
}

function buildSignatureLine(meta: CatalogMetaInput, rootPosix: string): string {
  return `<!-- pstack-catalog: gen=${CATALOG_GENERATOR_VERSION} version=${meta.version} sha=${meta.sha} root=${rootPosix} -->`
}

export function renderCatalogMarkdown(
  libraryDir: string,
  meta: CatalogMetaInput,
  finalRootDir = libraryDir
): string {
  const rootPosix = toPosixPath(finalRootDir)
  const playbooks = scanPlaybooks(libraryDir)
  const skills = scanWorkflowSkills(libraryDir)
  const principles = scanPrinciples(libraryDir)
  const closeCalls = extractCloseCalls(libraryDir)

  const sections: string[] = [
    buildSignatureLine(meta, rootPosix),
    '# pstack Catalog',
    '',
    `- **Root:** \`${rootPosix}\``,
    `- **Snapshot:** v${meta.version} (\`${meta.sha.slice(0, 7)}\`) · ${playbooks.length} playbooks · ${skills.length} skills · ${principles.length} principles`,
    '',
    '## Orca Precedence',
    '',
    '- This directory is a read-only methodology library; orchestration, permissions, and model/effort routing follow `orca-dispatch/SKILL.md` and `references/worker-roles.md`.',
    '- **Process skills first:** When multiple skills match, run process and diagnostic skills before implementation or polish skills.',

    '- Cursor-specific model slugs and `~/.cursor/rules/pstack-models.mdc` inside upstream docs are invalid in Orca; ignore them and use `worker-roles.md`.',
    '- Per upstream `pstack`, **Playbooks** belong to the dispatching Lead (extract needed steps into clean Worker briefs). **Workflow Skills** and **Principles** are shared on demand; if forbidden to spawn, complete the core work directly.',
    '',
    '### Cursor Term Equivalents',
    '',
    '- `Subagents section` / `poteto-agent` / `generalPurpose` / `cloud agent` → follow `worker-roles.md` with Orca Workers (`--worktree new-child` for isolation).',
    '- `control-ui` / `control-cli` (`cursor-team-kit`) → use the Orca embedded browser (`orca-cli`) or local workspace commands.',
    '- `/deslop` (`cursor-team-kit`) → use `skills/unslop/SKILL.md` and `skills/no-comments/SKILL.md`.',
    '- `/loop` / `Bugbot` → wait for Orca wakeups or use Orca automations. Never use shell `sleep` loops. Skip Cursor-cloud-only steps.',
    '- `todolist` / `AskQuestion` / `Non-negotiables` → use the active harness checklist and question tool. Follow `orca-dispatch` for operating discipline.',
    '- Local sync stores Markdown docs only (no upstream `.sh` scripts); ignore upstream `poteto-mode/worker.md` (superseded by `worker-roles.md`), and run `Opening a PR` only when the user asks to open a PR.',
    '',
    '## Playbooks (Lead-facing)',
    '',
    ...playbooks.map((pb) => `- **${pb.slug}** — ${pb.summary} (\`${pb.relPath}\`)`),
    '',
    '## Workflow Skills',
    '',
    ...skills.map((s) => `- **${s.name}** — ${s.firstSentence} (\`${s.relPath}\`)`)
  ]

  if (closeCalls.length > 0) {
    sections.push('', '## Close Calls', '', ...closeCalls)
  }

  sections.push(
    '',
    '## Principles',
    '',
    ...principles.map((p) => `- **${p.name}** — ${p.firstSentence} (\`${p.relPath}\`)`),
    ''
  )

  return sections.join('\n')
}

export function writeCatalogAtomic(
  targetDir: string,
  meta: CatalogMetaInput,
  finalRootDir = targetDir
): string {
  const content = renderCatalogMarkdown(targetDir, meta, finalRootDir)
  const dest = join(targetDir, CATALOG_FILENAME)
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, dest)
  return content
}

export function ensureCatalogUpToDate(
  libraryDir: string,
  meta: CatalogMetaInput
): CatalogStatus {
  const catalogPath = join(libraryDir, CATALOG_FILENAME)
  const expectedSig = buildSignatureLine(meta, toPosixPath(libraryDir))

  let content = ''
  let upToDate = false

  if (existsSync(catalogPath)) {
    content = readFileSync(catalogPath, 'utf8').replace(/\r\n/g, '\n')
    const firstLine = content.split('\n', 1)[0] ?? ''
    if (firstLine === expectedSig && content.includes('## Playbooks') && content.includes('## Principles')) {
      upToDate = true
    }
  }

  if (!upToDate && existsSync(libraryDir)) {
    content = writeCatalogAtomic(libraryDir, meta, libraryDir)
    upToDate = true
  }

  const lines = content ? content.split('\n') : []
  return {
    path: toPosixPath(catalogPath),
    exists: existsSync(catalogPath),
    upToDate,
    lineCount: lines.length,
    content
  }
}
