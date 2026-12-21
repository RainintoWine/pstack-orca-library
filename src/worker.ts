import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { ensureCatalogUpToDate, toPosixPath } from './catalog.ts'
import { checkDispatchReferences } from './checker.ts'
import { openPstackDocument, readDispatchStatus } from './dispatch.ts'
import { applyExposedSkills, readExposedSkills } from './exposed.ts'
import type { PstackPanelState } from './protocol.ts'
import { readSyncStatus, SYNC_TTL_MS, syncUpstream, type SyncOptions } from './sync.ts'

let syncTimer: ReturnType<typeof setInterval> | null = null

export function buildState(
  options: { home?: string; pluginRoot?: string; notice?: string | null } = {}
): PstackPanelState {
  const { meta, counts, libraryDir } = readSyncStatus(options)
  const catalog = ensureCatalogUpToDate(libraryDir, meta)
  const dispatch = readDispatchStatus(options)
  const check = checkDispatchReferences(libraryDir, options)

  return {
    version: meta.version,
    shortSha: meta.sha.slice(0, 7),
    sha: meta.sha,
    source: meta.source,
    syncedAt: meta.syncedAt,
    lastCheckedAt: meta.lastCheckedAt,
    lastError: meta.lastError ?? null,
    libraryDir: toPosixPath(libraryDir),
    counts,
    catalog,
    exposed: readExposedSkills(options.home ?? homedir()),
    dispatch,
    check,
    notice: options.notice ?? null
  }
}

export function formatStatusSummary(state: PstackPanelState): string {
  const dispatchReady = state.dispatch.skillFile.exists && state.dispatch.rolesFile.exists
  const checkSummary =
    state.check.issues.length === 0
      ? `引用体检通过 (${state.check.checkedCount} 条)`
      : `引用体检发现 ${state.check.issues.length} 处异常`

  return [
    `pstack v${state.version} (${state.shortSha} · ${state.source})`,
    `弹药库: ${state.counts.playbooks} 剧本 / ${state.counts.skills} 招式 / ${state.counts.principles} 原则`,
    `总菜单: ${state.catalog.path} (${state.catalog.exists ? `${state.catalog.lineCount} 行` : '缺失'})`,
    `编队配置: ${dispatchReady ? '已就绪' : '缺少文件'} · ${state.dispatch.routingRows.length} 条路由 · ${checkSummary}`,
    state.lastError ? `最近错误: ${state.lastError}` : null
  ]
    .filter(Boolean)
    .join('\n')
}

function withSkippedFiles(notice: string, skipped: string[]): string {
  return skipped.length ? notice + '。已跳过：' + skipped.join('、') : notice
}

export async function runSyncAndRefresh(
  orca: Pick<OrcaWorkerApi, 'log'> & { panels: Pick<OrcaWorkerApi['panels'], 'post'> },
  force: boolean,
  options: SyncOptions = {}
): Promise<PstackPanelState> {
  const res = await syncUpstream({ ...options, force })
  let notice: string
  if (!res.ok) {
    notice = `同步失败（继续沿用本地快照）：${res.error ?? '未知错误'}`
  } else if (res.updated) {
    notice = `已增量更新到 v${res.meta.version}（下载 ${res.downloaded}、复用 ${res.reused}、删除 ${res.removed}）并重建 CATALOG.md`
  } else if (res.skipped) {
    notice = `距离上次检查不足 6 小时，当前已是 v${res.meta.version}`
  } else {
    notice = `上游无变更，当前已是最新 v${res.meta.version} (${res.meta.sha.slice(0, 7)})`
  }

  if (res.updated) {
    const home = options.home ?? homedir()
    try {
      const { enabledSkills } = readExposedSkills(home)
      if (enabledSkills.length > 0) {
        notice = withSkippedFiles(notice, applyExposedSkills(home, enabledSkills))
      }
    } catch (err) {
      notice += '。刷新对话注入失败：' + (err instanceof Error ? err.message : String(err))
    }
  }

  const state = buildState({ ...options, notice })
  orca.log(notice)
  orca.panels.post('pstack.updated', state)
  return state
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('pstack.state', () => buildState())
  orca.panels.handle('pstack.openDocument', async (input) => {
    await openPstackDocument(input.id)
    return { opened: true as const }
  })

  orca.panels.handle('pstack.expose', (input) => {
    if (!Array.isArray(input?.skills) || !input.skills.every((name) => typeof name === 'string')) {
      throw new Error('对话注入请求需要技能名称数组')
    }
    const skipped = applyExposedSkills(homedir(), input.skills)
    const state = buildState({ notice: withSkippedFiles('已保存对话注入设置', skipped) })
    orca.panels.post('pstack.updated', state)
    return state
  })

  orca.panels.handle('pstack.sync', async (input) => {
    return await runSyncAndRefresh(orca, input?.force === true)
  })

  orca.commands.register('pstack.sync', async () => {
    const state = await runSyncAndRefresh(orca, true)
    return state.notice ?? formatStatusSummary(state)
  })

  orca.commands.register('pstack.status', () => {
    return formatStatusSummary(buildState())
  })

  // Non-blocking startup check (respects 6h TTL, serialized in sync.ts)
  void runSyncAndRefresh(orca, false).catch((err) => {
    orca.log(`Startup sync check failed: ${err instanceof Error ? err.message : String(err)}`)
  })

  if (syncTimer) clearInterval(syncTimer)
  syncTimer = setInterval(() => {
    void runSyncAndRefresh(orca, false).catch((err) => {
      orca.log(`Scheduled sync failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  }, SYNC_TTL_MS)
}

export function deactivate(): void {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
}
