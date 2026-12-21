import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CATALOG_FILENAME,
  ensureCatalogUpToDate,
  writeCatalogAtomic
} from './catalog.ts'

export const UPSTREAM_REPO = 'cursor/plugins'
export const UPSTREAM_BRANCH = 'main'
export const UPSTREAM_PATH = 'pstack'
export const SYNC_TTL_MS = 6 * 60 * 60 * 1000

const API_BASE = `https://api.github.com/repos/${UPSTREAM_REPO}`
const RAW_BASE = `https://raw.githubusercontent.com/${UPSTREAM_REPO}`
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export type LibraryCounts = {
  playbooks: number
  skills: number
  principles: number
  agents: number
  guide: number
}

export type SyncMeta = {
  repo: string
  branch: string
  upstreamPath: string
  sha: string
  version: string
  syncedAt: string
  lastCheckedAt: string
  etag: string | null
  source: 'bundled' | 'synced'
  fileCount: number
  blobs: Record<string, string>
  lastError?: string | null
}

export type SyncResult = {
  ok: boolean
  updated: boolean
  skipped: boolean
  downloaded: number
  reused: number
  removed: number
  meta: SyncMeta
  counts: LibraryCounts
  error?: string
}

export type SyncOptions = {
  home?: string
  pluginRoot?: string
  force?: boolean
  fetchFn?: typeof fetch
  now?: () => number
}

export function getPstackPaths(home = homedir()) {
  const root = join(home, '.pstack')
  return {
    root,
    current: join(root, 'current'),
    staging: join(root, `.staging-${process.pid}`),
    backup: join(root, `.backup-${process.pid}`),
    syncMeta: join(root, 'sync-meta.json')
  }
}

export function isAllowedUpstreamFile(repoRelPath: string): boolean {
  if (!repoRelPath.startsWith(`${UPSTREAM_PATH}/`)) return false
  const rel = repoRelPath.slice(`${UPSTREAM_PATH}/`.length)
  if (!isSafeRelPath(rel)) return false
  if (rel.toLowerCase() === CATALOG_FILENAME.toLowerCase()) return false
  return (
    rel.endsWith('.md') ||
    rel === 'LICENSE' ||
    rel === 'plugin.json' ||
    rel === '.cursor-plugin/plugin.json'
  )
}

export function isSafeRelPath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) {
    return false
  }
  const parts = rel.split('/')
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..' && !p.includes('\\'))
}

function readJsonFile<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  renameSync(tmp, filePath)
}

export function countLibrary(currentDir: string): LibraryCounts {
  const counts: LibraryCounts = { playbooks: 0, skills: 0, principles: 0, agents: 0, guide: 0 }
  if (!existsSync(currentDir)) return counts

  const playbooksDir = join(currentDir, 'skills', 'poteto-mode', 'playbooks')
  if (existsSync(playbooksDir)) {
    counts.playbooks = readdirSync(playbooksDir).filter((f) => f.endsWith('.md')).length
  }

  const skillsDir = join(currentDir, 'skills')
  if (existsSync(skillsDir)) {
    for (const entry of readdirSync(skillsDir)) {
      const skillFile = join(skillsDir, entry, 'SKILL.md')
      if (!existsSync(skillFile)) continue
      if (entry.startsWith('principle-')) {
        counts.principles++
      } else if (entry !== 'poteto-mode' && entry !== 'poteto-help' && entry !== 'setup-pstack') {
        counts.skills++
      }
    }
  }

  const agentsDir = join(currentDir, 'agents')
  if (existsSync(agentsDir)) {
    counts.agents = readdirSync(agentsDir).filter((f) => f.endsWith('.md')).length
  }

  const guideDir = join(currentDir, 'docs', 'guide')
  if (existsSync(guideDir)) {
    counts.guide = readdirSync(guideDir).filter((f) => f.endsWith('.md') && f !== 'README.md').length
  }

  return counts
}

export function validateLibraryDir(dir: string): void {
  const required = [
    join(dir, 'skills', 'poteto-mode', 'SKILL.md'),
    join(dir, 'skills', 'poteto-mode', 'worker.md'),
    join(dir, 'skills', 'poteto-mode', 'playbooks')
  ]
  for (const p of required) {
    if (!existsSync(p)) {
      throw new Error(`Incomplete pstack snapshot: missing ${p}`)
    }
  }
  const pbCount = readdirSync(join(dir, 'skills', 'poteto-mode', 'playbooks')).filter((f) =>
    f.endsWith('.md')
  ).length
  if (pbCount === 0) {
    throw new Error('Incomplete pstack snapshot: playbooks directory is empty')
  }
}

function copyDirRecursive(srcDir: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true })
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = join(srcDir, entry.name)
    const destPath = join(destDir, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath)
    } else if (entry.isFile()) {
      writeFileSync(destPath, readFileSync(srcPath))
    }
  }
}

function swapDirectory(stagingDir: string, targetDir: string, backupDir: string): () => void {
  if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true })
  const hadTarget = existsSync(targetDir)
  if (hadTarget) {
    renameSync(targetDir, backupDir)
  }
  try {
    renameSync(stagingDir, targetDir)
  } catch (err) {
    if (hadTarget && existsSync(backupDir) && !existsSync(targetDir)) {
      try {
        renameSync(backupDir, targetDir)
      } catch {
        // leave backup for recovery
      }
    }
    throw err
  }
  return () => {
    if (existsSync(backupDir)) {
      try {
        rmSync(backupDir, { recursive: true, force: true })
      } catch {
        // ignore non-critical backup cleanup error
      }
    }
  }
}

export function ensureLibraryBootstrapped(options: { home?: string; pluginRoot?: string } = {}): SyncMeta {
  const paths = getPstackPaths(options.home)
  const pluginRoot = options.pluginRoot ?? PLUGIN_ROOT
  const existingMeta = readJsonFile<SyncMeta>(paths.syncMeta)

  if (existingMeta && existsSync(paths.current)) {
    try {
      validateLibraryDir(paths.current)
      ensureCatalogUpToDate(paths.current, existingMeta)
      return existingMeta
    } catch {
      // fall through and re-hydrate from bundled snapshot
    }
  }

  const snapDir = join(pluginRoot, 'snapshot', 'pstack')
  const snapMetaPath = join(pluginRoot, 'snapshot', 'meta.json')
  if (!existsSync(snapDir) || !existsSync(snapMetaPath)) {
    throw new Error(`Bundled pstack snapshot missing at ${snapDir}`)
  }

  const bundled = readJsonFile<Partial<SyncMeta>>(snapMetaPath) ?? {}
  const nowIso = new Date().toISOString()
  const meta: SyncMeta = {
    repo: bundled.repo ?? UPSTREAM_REPO,
    branch: bundled.branch ?? UPSTREAM_BRANCH,
    upstreamPath: bundled.upstreamPath ?? UPSTREAM_PATH,
    sha: bundled.sha ?? 'bundled',
    version: bundled.version ?? '0.0.0',
    syncedAt: bundled.syncedAt ?? nowIso,
    lastCheckedAt: bundled.syncedAt ?? nowIso,
    etag: null,
    source: 'bundled',
    fileCount: bundled.fileCount ?? Object.keys(bundled.blobs ?? {}).length,
    blobs: bundled.blobs ?? {},
    lastError: null
  }

  mkdirSync(paths.root, { recursive: true })
  const staging = `${paths.staging}-${Date.now()}`
  if (existsSync(staging)) rmSync(staging, { recursive: true, force: true })
  copyDirRecursive(snapDir, staging)
  validateLibraryDir(staging)
  writeCatalogAtomic(staging, meta, paths.current)
  const cleanupBackup = swapDirectory(staging, paths.current, `${paths.backup}-${Date.now()}`)
  writeJsonAtomic(paths.syncMeta, meta)
  cleanupBackup()
  return meta
}

export function readSyncStatus(options: { home?: string; pluginRoot?: string } = {}): {
  meta: SyncMeta
  counts: LibraryCounts
  libraryDir: string
} {
  const paths = getPstackPaths(options.home)
  const meta = ensureLibraryBootstrapped(options)
  return {
    meta,
    counts: countLibrary(paths.current),
    libraryDir: paths.current
  }
}

const inFlightByHome = new Map<string, Promise<SyncResult>>()

export function syncUpstream(options: SyncOptions = {}): Promise<SyncResult> {
  const key = resolve(options.home ?? homedir())
  const existing = inFlightByHome.get(key)
  if (existing) return existing

  const task = runSyncUpstream(options).finally(() => {
    inFlightByHome.delete(key)
  })
  inFlightByHome.set(key, task)
  return task
}

async function fetchJson(
  fetchFn: typeof fetch,
  url: string,
  etag?: string | null
): Promise<{ notModified: boolean; status: number; etag: string | null; data?: unknown }> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'pstack-orca-library'
  }
  if (etag) headers['If-None-Match'] = etag

  const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(20_000) })
  if (res.status === 304) {
    return { notModified: true, status: 304, etag: res.headers.get('etag') ?? etag ?? null }
  }
  if (!res.ok) {
    throw new Error(`GitHub API HTTP ${res.status} for ${url}`)
  }
  return {
    notModified: false,
    status: res.status,
    etag: res.headers.get('etag'),
    data: await res.json()
  }
}

async function fetchText(fetchFn: typeof fetch, url: string): Promise<string> {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': 'pstack-orca-library' },
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`)
  }
  return await res.text()
}

async function runSyncUpstream(options: SyncOptions): Promise<SyncResult> {
  const paths = getPstackPaths(options.home)
  const fetchFn = options.fetchFn ?? fetch
  const nowMs = (options.now ?? Date.now)()
  const nowIso = new Date(nowMs).toISOString()

  const currentMeta = ensureLibraryBootstrapped(options)
  const lastCheckedMs = currentMeta.lastCheckedAt ? Date.parse(currentMeta.lastCheckedAt) : 0

  if (!options.force && lastCheckedMs && nowMs - lastCheckedMs < SYNC_TTL_MS) {
    return {
      ok: true,
      updated: false,
      skipped: true,
      downloaded: 0,
      reused: 0,
      removed: 0,
      meta: currentMeta,
      counts: countLibrary(paths.current)
    }
  }

  const stagingDir = `${paths.staging}-${nowMs}`
  const backupDir = `${paths.backup}-${nowMs}`

  try {
    // Step 1: Conditional check on latest commit touching pstack/
    const commitsUrl = `${API_BASE}/commits?sha=${encodeURIComponent(UPSTREAM_BRANCH)}&path=${encodeURIComponent(UPSTREAM_PATH)}&per_page=1`
    const commitRes = await fetchJson(fetchFn, commitsUrl, options.force ? null : currentMeta.etag)

    if (commitRes.notModified) {
      const nextMeta: SyncMeta = {
        ...currentMeta,
        etag: commitRes.etag ?? currentMeta.etag,
        lastCheckedAt: nowIso,
        lastError: null
      }
      writeJsonAtomic(paths.syncMeta, nextMeta)
      return {
        ok: true,
        updated: false,
        skipped: false,
        downloaded: 0,
        reused: 0,
        removed: 0,
        meta: nextMeta,
        counts: countLibrary(paths.current)
      }
    }

    const commitList = Array.isArray(commitRes.data) ? commitRes.data : []
    const latestSha = typeof commitList[0]?.sha === 'string' ? commitList[0].sha : null
    if (!latestSha) {
      throw new Error('Upstream commits response was empty')
    }

    if (latestSha === currentMeta.sha && !options.force) {
      const nextMeta: SyncMeta = {
        ...currentMeta,
        etag: commitRes.etag ?? currentMeta.etag,
        lastCheckedAt: nowIso,
        lastError: null
      }
      writeJsonAtomic(paths.syncMeta, nextMeta)
      return {
        ok: true,
        updated: false,
        skipped: false,
        downloaded: 0,
        reused: 0,
        removed: 0,
        meta: nextMeta,
        counts: countLibrary(paths.current)
      }
    }

    // Step 2: Fetch recursive tree at latestSha and diff by Git blob SHA
    const treeUrl = `${API_BASE}/git/trees/${encodeURIComponent(latestSha)}?recursive=1`
    const treeRes = await fetchJson(fetchFn, treeUrl)
    const treeData = treeRes.data as {
      truncated?: boolean
      tree?: { path?: string; type?: string; sha?: string }[]
    }
    if (treeData?.truncated) {
      throw new Error('GitHub tree response was truncated; keeping existing snapshot')
    }

    const items = (treeData?.tree ?? []).filter(
      (entry): entry is { path: string; type: 'blob'; sha: string } =>
        entry.type === 'blob' &&
        typeof entry.path === 'string' &&
        typeof entry.sha === 'string' &&
        isAllowedUpstreamFile(entry.path)
    )
    if (items.length === 0) {
      throw new Error('No allowed pstack files found in upstream tree')
    }

    mkdirSync(stagingDir, { recursive: true })
    const oldBlobs = currentMeta.blobs ?? {}
    const nextBlobs: Record<string, string> = {}
    const toDownload: { rel: string; repoPath: string; sha: string }[] = []
    let reused = 0

    for (const item of items) {
      const rel = item.path.slice(`${UPSTREAM_PATH}/`.length)
      nextBlobs[rel] = item.sha
      const existingFile = join(paths.current, ...rel.split('/'))
      if (oldBlobs[rel] === item.sha && existsSync(existingFile) && statSync(existingFile).isFile()) {
        const dest = join(stagingDir, ...rel.split('/'))
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, readFileSync(existingFile))
        reused++
      } else {
        toDownload.push({ rel, repoPath: item.path, sha: item.sha })
      }
    }

    // Download only changed/new blobs with bounded concurrency
    const CONCURRENCY = 6
    for (let i = 0; i < toDownload.length; i += CONCURRENCY) {
      const batch = toDownload.slice(i, i + CONCURRENCY)
      await Promise.all(
        batch.map(async (file) => {
          const url = `${RAW_BASE}/${latestSha}/${file.repoPath}`
          const text = await fetchText(fetchFn, url)
          const dest = join(stagingDir, ...file.rel.split('/'))
          mkdirSync(dirname(dest), { recursive: true })
          writeFileSync(dest, text, 'utf8')
        })
      )
    }

    validateLibraryDir(stagingDir)

    let removed = 0
    for (const oldRel of Object.keys(oldBlobs)) {
      if (!(oldRel in nextBlobs)) removed++
    }

    const remotePluginJson = readJsonFile<{ version?: string }>(join(stagingDir, 'plugin.json'))
    const remoteVersion =
      typeof remotePluginJson?.version === 'string' ? remotePluginJson.version : currentMeta.version

    writeCatalogAtomic(stagingDir, { version: remoteVersion, sha: latestSha }, paths.current)
    const cleanupBackup = swapDirectory(stagingDir, paths.current, backupDir)

    // Commit meta + ETag BEFORE removing backupDir
    const nextMeta: SyncMeta = {
      repo: UPSTREAM_REPO,
      branch: UPSTREAM_BRANCH,
      upstreamPath: UPSTREAM_PATH,
      sha: latestSha,
      version: remoteVersion,
      syncedAt: nowIso,
      lastCheckedAt: nowIso,
      etag: commitRes.etag ?? currentMeta.etag,
      source: 'synced',
      fileCount: items.length,
      blobs: nextBlobs,
      lastError: null
    }
    writeJsonAtomic(paths.syncMeta, nextMeta)
    cleanupBackup()

    return {
      ok: true,
      updated: true,
      skipped: false,
      downloaded: toDownload.length,
      reused,
      removed,
      meta: nextMeta,
      counts: countLibrary(paths.current)
    }
  } catch (err) {
    if (existsSync(stagingDir)) rmSync(stagingDir, { recursive: true, force: true })
    const message = err instanceof Error ? err.message : String(err)
    const errorMeta: SyncMeta = {
      ...currentMeta,
      lastError: message
    }
    try {
      writeJsonAtomic(paths.syncMeta, errorMeta)
    } catch {
      // ignore meta write failure on error path
    }
    return {
      ok: false,
      updated: false,
      skipped: false,
      downloaded: 0,
      reused: 0,
      removed: 0,
      meta: errorMeta,
      counts: countLibrary(paths.current),
      error: message
    }
  }
}
