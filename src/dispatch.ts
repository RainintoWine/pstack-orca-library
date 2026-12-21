import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG_FILENAME, toPosixPath } from './catalog.ts'
import { getPstackPaths } from './sync.ts'

export type PstackDocumentId = 'skill' | 'roles' | 'catalog'

export function pstackDocumentPath(id: PstackDocumentId, home?: string): string {
  const paths = getDispatchPaths(home)
  if (id === 'skill') return paths.skillFile
  if (id === 'roles') return paths.rolesFile
  if (id === 'catalog') return join(getPstackPaths(home).current, CATALOG_FILENAME)
  throw new Error('未知的 pstack 文档')
}

export function openPstackDocument(id: PstackDocumentId): Promise<void> {
  const path = pstackDocumentPath(id)
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('找不到文档：' + path)
  }

  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [path], { stdio: 'ignore' })
      child.once('error', reject)
      child.once('exit', (code) => {
        if (code === 0) resolve()
        else reject(new Error('系统未能打开文件：' + path))
      })
      return
    }

    const viewer = fileURLToPath(new URL('./dispatch-viewer.ps1', import.meta.url))
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-File', viewer], {
      windowsHide: true,
      env: { ...process.env, PSTACK_DISPATCH_VIEWER_PATH: path },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let diagnostics = ''
    child.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-4000) })
    child.stdout.once('data', () => {
      child.stdout.destroy()
      child.stderr.destroy()
      child.unref()
      resolve()
    })
    child.once('error', reject)
    child.once('exit', () => reject(new Error(diagnostics.trim() || '无法弹出文档窗口')))
  })
}

export type DispatchFileInfo = {
  name: 'SKILL.md' | 'worker-roles.md'
  path: string
  exists: boolean
  mtimeIso: string | null
  sizeBytes: number
}

export type RoutingRow = {
  lane: string
  primary: string
  backup: string
}

export type DispatchStatus = {
  dir: string
  skillFile: DispatchFileInfo
  rolesFile: DispatchFileInfo
  routingRows: RoutingRow[]
}

export function getDispatchPaths(home = homedir()) {
  const dir = join(home, '.agents', 'skills', 'orca-dispatch')
  return {
    dir,
    skillFile: join(dir, 'SKILL.md'),
    rolesFile: join(dir, 'references', 'worker-roles.md')
  }
}

function inspectFile(name: 'SKILL.md' | 'worker-roles.md', filePath: string): DispatchFileInfo {
  if (!existsSync(filePath)) {
    return {
      name,
      path: toPosixPath(filePath),
      exists: false,
      mtimeIso: null,
      sizeBytes: 0
    }
  }
  const st = statSync(filePath)
  return {
    name,
    path: toPosixPath(filePath),
    exists: true,
    mtimeIso: st.mtime.toISOString(),
    sizeBytes: st.size
  }
}

/**
 * Parses the Markdown `## Routing Table` section from `worker-roles.md`.
 * Preserves all 3 columns verbatim (stripped of outer pipes/whitespace).
 */
export function parseRoutingTable(markdown: string): RoutingRow[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const headingIdx = lines.findIndex((line) => /^##\s+Routing Table\s*$/i.test(line.trim()))
  if (headingIdx === -1) return []

  const rows: RoutingRow[] = []
  let inTable = false

  for (let i = headingIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (/^##\s+/.test(trimmed)) break
    if (!trimmed.startsWith('|')) {
      if (inTable && trimmed === '') break
      continue
    }
    inTable = true
    const cells = trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim())
    if (cells.length < 3) continue
    // Skip header and separator rows
    if (/^Role\s*\/\s*Lane$/i.test(cells[0]) || /^-+$/.test(cells[0].replace(/:/g, ''))) {
      continue
    }
    rows.push({
      lane: cells[0].replace(/\*\*/g, ''),
      primary: cells[1].replace(/\*\*/g, ''),
      backup: cells[2].replace(/\*\*/g, '')
    })
  }
  return rows
}

export function readDispatchStatus(options: { home?: string } = {}): DispatchStatus {
  const paths = getDispatchPaths(options.home)
  const skillFile = inspectFile('SKILL.md', paths.skillFile)
  const rolesFile = inspectFile('worker-roles.md', paths.rolesFile)

  let routingRows: RoutingRow[] = []
  if (rolesFile.exists) {
    try {
      routingRows = parseRoutingTable(readFileSync(paths.rolesFile, 'utf8'))
    } catch {
      routingRows = []
    }
  }

  return {
    dir: toPosixPath(paths.dir),
    skillFile,
    rolesFile,
    routingRows
  }
}
