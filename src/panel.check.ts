import { defineCheck } from 'orca/testing'
import type { PstackPanelState } from './protocol.ts'

const base: PstackPanelState = {
  version: '0.15.51',
  shortSha: 'aa9d1df',
  sha: 'aa9d1df1234567890aa9d1df1234567890aa9d1df',
  source: 'synced',
  syncedAt: '2026-12-19T00:00:00.000Z',
  lastCheckedAt: '2026-12-19T00:00:00.000Z',
  lastError: null,
  libraryDir: '/home/user/.pstack/current',
  counts: { playbooks: 22, skills: 33, principles: 24, agents: 2, guide: 10 },
  catalog: {
    path: '/home/user/.pstack/current/CATALOG.md',
    exists: true,
    upToDate: true,
    lineCount: 96,
    content: '# pstack Catalog\n- bug-fix'
  },
  exposed: {
    skills: [
      { name: 'tdd', category: 'build', zhTitle: '测试驱动开发', zhSummary: '先写失败用例。', description: 'Write a regression test.', firstSentence: 'Write a regression test.', relPath: 'skills/tdd/SKILL.md' },
      { name: 'teach', category: 'understand', zhTitle: '讲懂一件事', zhSummary: '用浅白语言解释。', description: 'Explain work plainly.', firstSentence: 'Explain work plainly.', relPath: 'skills/teach/SKILL.md' }
    ],
    enabledSkills: [],
    characterCount: 0,
    modifiedByUser: [],
    untranslatedSkills: []
  },
  dispatch: {
    dir: '/home/user/.agents/skills/orca-dispatch',
    skillFile: {
      name: 'SKILL.md',
      path: '/home/user/.agents/skills/orca-dispatch/SKILL.md',
      exists: true,
      mtimeIso: '2026-12-19T00:00:00.000Z',
      sizeBytes: 4500
    },
    rolesFile: {
      name: 'worker-roles.md',
      path: '/home/user/.agents/skills/orca-dispatch/references/worker-roles.md',
      exists: true,
      mtimeIso: '2026-12-19T00:00:00.000Z',
      sizeBytes: 4100
    },
    routingRows: [
      { lane: 'Scout', primary: 'AG · xxx · low', backup: 'CX · xxx · low' },
      { lane: 'Build — hard logic', primary: 'CX · xxx · medium', backup: 'DS · xxx · high' }
    ]
  },
  check: {
    checkedCount: 6,
    issues: []
  },
  notice: null
}

export default defineCheck({
  ready: {
    requests: {
      'pstack.state': base
    }
  },
  brokenLinks: {
    requests: {
      'pstack.state': {
        ...base,
        check: {
          checkedCount: 6,
          issues: [
            {
              sourceFile: 'SKILL.md',
              line: 61,
              rawRef: 'principles/principle-prove-it-works',
              resolvedPath: 'principles/principle-prove-it-works',
              suggestion: 'skills/principle-prove-it-works/SKILL.md'
            }
          ]
        }
      }
    }
  },
  skills: {
    persisted: { plugin: { 'pstack.tab': 'skills' } },
    requests: {
      'pstack.state': {
        ...base,
        exposed: { ...base.exposed, enabledSkills: ['tdd'], characterCount: 240, modifiedByUser: ['tdd'] }
      }
    }
  },
  catalog: {
    persisted: { plugin: { 'pstack.tab': 'catalog' } }
  },
  syncError: {
    requests: {
      'pstack.state': {
        ...base,
        lastError: 'GitHub API HTTP 403'
      }
    }
  }
})
