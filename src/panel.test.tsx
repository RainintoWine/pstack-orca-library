import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panelModule from './panel.tsx'
import type { PstackPanelState } from './protocol.ts'

let panel: TestPanel | undefined
afterEach(() => panel?.unmount())

function sampleState(overrides: Partial<PstackPanelState> = {}): PstackPanelState {
  return {
    version: '0.15.51',
    shortSha: 'aa9d1df',
    sha: 'aa9d1df1234567890aa9d1df1234567890aa9d1df',
    source: 'bundled',
    syncedAt: '2026-12-18T00:00:00.000Z',
    lastCheckedAt: '2026-12-18T00:00:00.000Z',
    lastError: null,
    libraryDir: 'C:/Users/Test/.pstack/current',
    counts: { playbooks: 22, skills: 33, principles: 24, agents: 2, guide: 10 },
    catalog: {
      path: 'C:/Users/Test/.pstack/current/CATALOG.md',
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
      dir: 'C:/Users/Test/.agents/skills/orca-dispatch',
      skillFile: {
        name: 'SKILL.md',
        path: 'C:/Users/Test/.agents/skills/orca-dispatch/SKILL.md',
        exists: true,
        mtimeIso: '2026-12-19T00:00:00.000Z',
        sizeBytes: 4200
      },
      rolesFile: {
        name: 'worker-roles.md',
        path: 'C:/Users/Test/.agents/skills/orca-dispatch/references/worker-roles.md',
        exists: true,
        mtimeIso: '2026-12-19T00:00:00.000Z',
        sizeBytes: 3800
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
    notice: null,
    ...overrides
  }
}

test('keeps sync and routing details collapsed and expands full route values and sync actions', async () => {
  let synced = false
  const host = mockHost({
    requests: {
      'pstack.state': () => sampleState(),
      'pstack.sync': () => {
        synced = true
        return sampleState({
          source: 'synced',
          notice: '上游无变更，当前已是最新 v0.15.51 (aa9d1df)'
        })
      }
    }
  })

  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ text: /0\.15\.51/ }))
  assert.ok(panel.find({ text: '已就绪' }))
  assert.ok(panel.find({ text: /路径体检通过/ }))
  for (const label of ['Playbooks', 'Workflow Skills', 'Principles', '对话注入']) {
    assert.ok(panel.find({ text: label }))
  }
  const syncDetails = { type: 'Collapsible', label: '更新与同步' }
  const routing = { type: 'Collapsible', label: '实时模型路由' }
  const model = { text: 'AG · xxx · low' }
  assert.equal(panel.findAll({ type: 'Collapsible' })[0].label, '更新与同步')
  assert.match(String(panel.find(syncDetails)?.props.description), /^内置离线快照 · 同步于 .+/)
  assert.equal(panel.find(model), null)
  assert.equal(panel.find({ role: 'button', text: '立即同步上游' }), null)
  await panel.toggle(routing)
  assert.ok(panel.find(model))
  assert.ok(panel.find({ text: 'CX · xxx · low' }))
  assert.ok(panel.find({ text: 'DS · xxx · high' }))
  await panel.toggle(routing)
  assert.equal(panel.find(model), null)

  await panel.toggle(syncDetails)
  assert.ok(panel.find({ text: '上次成功同步' }))
  assert.ok(panel.find({ text: '上次检查上游' }))

  await panel.press({ role: 'button', text: '立即同步上游' })
  assert.equal(synced, true)
  assert.ok(panel.find({ text: /上游无变更/ }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('requests separate windows for both live dispatch configuration documents', async () => {
  const requested: string[] = []
  const host = mockHost({
    requests: {
      'pstack.state': () => sampleState(),
      'pstack.openDocument': ({ id }) => {
        requested.push(id)
        return { opened: true }
      }
    }
  })
  panel = await mount(panelModule, { host })
  assert.deepEqual(requested, [])
  for (const title of ['编队调度规则', '岗位与模型路由']) {
    await panel.press({ role: 'button', text: title })
  }
  assert.deepEqual(requested, ['skill', 'roles'])
  assert.equal(panel.find({ type: 'Markdown' }), null)
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('surfaces broken path check issues in panel', async () => {
  const host = mockHost({
    requests: {
      'pstack.state': () =>
        sampleState({
          check: {
            checkedCount: 5,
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
        })
    }
  })

  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ text: /发现 1 处断链/ }))
  assert.ok(panel.find({ text: /principles\/principle-prove-it-works/ }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('navigates all tabs, filters by Chinese title, slug, English description, and category, and toggles skills', async () => {
  const requested: string[][] = []
  const host = mockHost({
    requests: {
      'pstack.state': () => sampleState(),
      'pstack.expose': ({ skills }) => {
        requested.push(skills)
        return sampleState({
          exposed: { ...sampleState().exposed, enabledSkills: skills, characterCount: skills.length * 240 }
        })
      }
    }
  })
  panel = await mount(panelModule, { host })
  const tabs = { type: 'Tabs', label: '方法库导航' }
  const search = { type: 'Input', label: '搜索技能' }
  const filter = { type: 'Select', label: '技能分类' }
  const tdd = { type: 'Switch', label: '在对话中注入 tdd' }
  const teach = { type: 'Switch', label: '在对话中注入 teach' }
  assert.equal(panel.valueOf(tabs), 'overview')

  await panel.select(tabs, 'skills')
  assert.ok(panel.find(tdd))
  assert.ok(panel.find(teach))
  assert.ok(panel.find({ type: 'Badge', text: '对话注入 0 / 2 项 · 约 0 字符' }))
  for (const term of ['测试驱动', 'TDD', 'regression']) {
    await panel.type(search, term, { replace: true })
    assert.ok(panel.find(tdd))
    assert.equal(panel.find(teach), null)
  }

  await panel.type(search, '', { replace: true })
  await panel.select(filter, 'understand')
  assert.equal(panel.find(tdd), null)
  assert.ok(panel.find(teach))
  await panel.select(filter, 'build')
  assert.equal(panel.find(teach), null)
  assert.equal(panel.valueOf(tdd), false)
  await panel.toggle(tdd)
  assert.deepEqual(requested, [['tdd']])
  assert.equal(panel.valueOf(tdd), true)
  assert.ok(panel.find({ type: 'Badge', text: '对话注入 1 / 2 项 · 约 240 字符' }))

  await panel.select(filter, 'enabled')
  assert.ok(panel.find(tdd))
  assert.equal(panel.find(teach), null)
  await panel.toggle(tdd)
  assert.deepEqual(requested, [['tdd'], []])
  assert.ok(panel.find({ text: '没有符合条件的技能' }))

  await panel.select(tabs, 'catalog')
  assert.equal(panel.find({ type: 'Markdown' })?.props.content, '# pstack Catalog\n- bug-fix')
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('bulk selection applies to visible skills and preserves other choices', async () => {
  const requests: string[][] = []
  const host = mockHost({
    requests: {
      'pstack.state': () => sampleState(),
      'pstack.expose': ({ skills }) => {
        requests.push(skills)
        return sampleState({ exposed: { ...sampleState().exposed, enabledSkills: skills } })
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.select({ type: 'Tabs', label: '方法库导航' }, 'skills')

  const all = { role: 'button', text: '全选' }
  const clear = { role: 'button', text: '取消全选' }
  assert.equal(panel.find(clear)?.disabled, true)
  await panel.press(all)
  assert.equal(panel.find(all)?.disabled, true)
  assert.deepEqual(requests, [['tdd', 'teach']])

  await panel.select({ type: 'Select', label: '技能分类' }, 'build')
  await panel.press({ role: 'button', text: '取消勾选筛选结果' })
  assert.deepEqual(requests.at(-1), ['teach'])
  await panel.press({ role: 'button', text: '全选筛选结果' })
  assert.deepEqual(requests.at(-1), ['teach', 'tdd'])

  await panel.select({ type: 'Select', label: '技能分类' }, 'all')
  await panel.press(clear)
  assert.deepEqual(requests.at(-1), [])
  assert.deepEqual(panel.errors, [])
})

test('pops out the method index and keeps the inline preview', async () => {
  const requested: string[] = []
  const host = mockHost({
    requests: {
      'pstack.state': () => sampleState(),
      'pstack.openDocument': ({ id }) => {
        requested.push(id)
        return { opened: true }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.select({ type: 'Tabs', label: '方法库导航' }, 'catalog')
  await panel.press({ role: 'button', text: '弹出 CATALOG.md' })
  assert.deepEqual(requested, ['catalog'])
  assert.equal(panel.find({ type: 'Markdown' })?.props.content, '# pstack Catalog\n- bug-fix')
  assert.deepEqual(panel.errors, [])
})
