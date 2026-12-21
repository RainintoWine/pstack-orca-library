import type { CatalogStatus } from './catalog.ts'
import type { PathCheckReport } from './checker.ts'
import type { PstackDocumentId, DispatchStatus } from './dispatch.ts'

import type { ExposedSkills } from './exposed.ts'

export type PstackPanelState = {
  version: string
  shortSha: string
  sha: string
  source: 'bundled' | 'synced'
  syncedAt: string
  lastCheckedAt: string
  lastError: string | null
  libraryDir: string
  counts: {
    playbooks: number
    skills: number
    principles: number
    agents: number
    guide: number
  }
  catalog: CatalogStatus
  exposed: ExposedSkills
  dispatch: DispatchStatus
  check: PathCheckReport
  notice: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'pstack.openDocument': { input: { id: PstackDocumentId }; output: { opened: true } }
    'pstack.state': { output: PstackPanelState }
    'pstack.expose': { input: { skills: string[] }; output: PstackPanelState }
    'pstack.sync': { input?: { force?: boolean }; output: PstackPanelState }
  }
  interface PluginPanelEvents {
    'pstack.updated': PstackPanelState
  }
}
