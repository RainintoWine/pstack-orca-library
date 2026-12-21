import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDispatchPaths } from './dispatch.ts'

export type PathCheckIssue = {
  sourceFile: 'SKILL.md' | 'worker-roles.md'
  line: number
  rawRef: string
  resolvedPath: string
  suggestion?: string
}

export type PathCheckReport = {
  checkedCount: number
  issues: PathCheckIssue[]
}

type RefMatch = {
  rawRef: string
  kind: 'skill' | 'playbook' | 'principle_wrong_dir'
  relPath: string
  suggestion?: string
}

// Matches explicit pstack path references inside backticks, ignoring bare external skill names.
const BACKTICK_RE = /`([^`\r\n]+)`/g

function classifyPstackRef(raw: string): RefMatch | null {
  const cleaned = raw.trim().replace(/^~\/\.pstack\/current\//, '')

  // Ignore template placeholders like skills/<name>/SKILL.md or playbooks/<slug>.md
  if (cleaned.includes('<') || cleaned.includes('>') || cleaned.includes('*')) {
    return null
  }

  // Wrong `principles/<name>` path (upstream stores principles under `skills/principle-<name>/SKILL.md`)
  const wrongPrinciple = /^principles\/([a-z0-9-]+)(?:\/SKILL\.md)?$/i.exec(cleaned)
  if (wrongPrinciple) {
    const slug = wrongPrinciple[1]
    const skillName = slug.startsWith('principle-') ? slug : `principle-${slug}`
    return {
      rawRef: raw,
      kind: 'principle_wrong_dir',
      relPath: `principles/${slug}`,
      suggestion: `skills/${skillName}/SKILL.md`
    }
  }

  // Full playbook path: skills/poteto-mode/playbooks/<slug>.md
  const fullPlaybook = /^skills\/poteto-mode\/playbooks\/([a-z0-9-]+)\.md$/i.exec(cleaned)
  if (fullPlaybook) {
    return {
      rawRef: raw,
      kind: 'playbook',
      relPath: `skills/poteto-mode/playbooks/${fullPlaybook[1]}.md`
    }
  }

  // Short playbook path: playbooks/<slug> or playbooks/<slug>.md
  const shortPlaybook = /^playbooks\/([a-z0-9-]+)(?:\.md)?$/i.exec(cleaned)
  if (shortPlaybook) {
    return {
      rawRef: raw,
      kind: 'playbook',
      relPath: `skills/poteto-mode/playbooks/${shortPlaybook[1]}.md`
    }
  }

  // Skill or principle path: skills/<name> or skills/<name>/SKILL.md
  const skillRef = /^skills\/([a-z0-9-]+)(?:\/SKILL\.md)?$/i.exec(cleaned)
  if (skillRef) {
    return {
      rawRef: raw,
      kind: 'skill',
      relPath: `skills/${skillRef[1]}/SKILL.md`
    }
  }

  return null
}

export function checkMarkdownRefs(
  sourceFile: 'SKILL.md' | 'worker-roles.md',
  markdown: string,
  libraryDir: string
): PathCheckReport {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const seen = new Set<string>()
  let checkedCount = 0
  const issues: PathCheckIssue[] = []

  for (let idx = 0; idx < lines.length; idx++) {
    const lineText = lines[idx]
    BACKTICK_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = BACKTICK_RE.exec(lineText)) !== null) {
      const ref = classifyPstackRef(m[1])
      if (!ref) continue
      const key = `${idx + 1}:${ref.rawRef}`
      if (seen.has(key)) continue
      seen.add(key)

      checkedCount++
      if (ref.kind === 'principle_wrong_dir') {
        const suggestedExists = ref.suggestion
          ? existsSync(join(libraryDir, ...ref.suggestion.split('/')))
          : false
        issues.push({
          sourceFile,
          line: idx + 1,
          rawRef: ref.rawRef,
          resolvedPath: ref.relPath,
          suggestion: suggestedExists ? ref.suggestion : undefined
        })
        continue
      }

      const fullPath = join(libraryDir, ...ref.relPath.split('/'))
      if (!existsSync(fullPath)) {
        issues.push({
          sourceFile,
          line: idx + 1,
          rawRef: ref.rawRef,
          resolvedPath: ref.relPath
        })
      }
    }
  }

  return { checkedCount, issues }
}

export function checkDispatchReferences(
  libraryDir: string,
  options: { home?: string } = {}
): PathCheckReport {
  const paths = getDispatchPaths(options.home)
  let checkedCount = 0
  const issues: PathCheckIssue[] = []

  const targets: Array<{ name: 'SKILL.md' | 'worker-roles.md'; filePath: string }> = [
    { name: 'SKILL.md', filePath: paths.skillFile },
    { name: 'worker-roles.md', filePath: paths.rolesFile }
  ]

  for (const target of targets) {
    if (!existsSync(target.filePath)) continue
    const raw = readFileSync(target.filePath, 'utf8')
    const report = checkMarkdownRefs(target.name, raw, libraryDir)
    checkedCount += report.checkedCount
    issues.push(...report.issues)
  }

  return { checkedCount, issues }
}
