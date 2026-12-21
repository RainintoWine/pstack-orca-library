import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import {
  CATALOG_FILENAME,
  ensureCatalogUpToDate,
  extractCloseCalls,
  renderCatalogMarkdown
} from './catalog.ts'
import { checkDispatchReferences, checkMarkdownRefs } from './checker.ts'
import { pstackDocumentPath, parseRoutingTable, readDispatchStatus } from './dispatch.ts'
import { applyExposedSkills, readExposedSkills } from './exposed.ts'
import { ensureLibraryBootstrapped, isAllowedUpstreamFile, syncUpstream } from './sync.ts'
import { buildState, runSyncAndRefresh } from './worker.ts'

const tempHomes: string[] = []

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pstack-orca-library-test-'))
  tempHomes.push(dir)
  return dir
}

afterEach(() => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

test('filters allowed upstream files and reserves CATALOG.md', () => {
  assert.equal(isAllowedUpstreamFile('pstack/skills/poteto-mode/SKILL.md'), true)
  assert.equal(isAllowedUpstreamFile('pstack/plugin.json'), true)
  assert.equal(isAllowedUpstreamFile('pstack/LICENSE'), true)
  assert.equal(isAllowedUpstreamFile('pstack/CATALOG.md'), false)
  assert.equal(isAllowedUpstreamFile('pstack/catalog.md'), false)
  assert.equal(isAllowedUpstreamFile('pstack/skills/make-bot-ui/SKILL.md'), true)
  assert.equal(isAllowedUpstreamFile('pstack/scripts/evil.sh'), false)
  assert.equal(isAllowedUpstreamFile('pstack/../secrets.md'), false)
  assert.equal(isAllowedUpstreamFile('other/SKILL.md'), false)
})

test('bootstraps snapshot, generates CATALOG.md with live Close Calls, and self-heals when deleted', () => {
  const home = makeTempHome()
  const meta = ensureLibraryBootstrapped({ home })
  const libraryDir = join(home, '.pstack', 'current')
  const catalogPath = join(libraryDir, CATALOG_FILENAME)

  assert.equal(meta.source, 'bundled')
  assert.ok(meta.fileCount > 100)
  assert.equal(existsSync(catalogPath), true)

  const closeCalls = extractCloseCalls(libraryDir)
  assert.equal(closeCalls.length, 6)
  assert.ok(closeCalls[0].includes('/how'))

  const content = readFileSync(catalogPath, 'utf8')
  assert.ok(content.includes(`sha=${meta.sha}`))
  assert.match(content, /^<!-- pstack-catalog: gen=5 /)
  const precedence = content.split('## Orca Precedence')[1].split('## Playbooks')[0]
  assert.match(precedence, /Process skills first.*process and diagnostic skills before implementation or polish/)
  const mappings = precedence.split('### Cursor Term Equivalents')[1].trim().split('\n')
  assert.equal(mappings.length, 6)
  for (const [pattern, mapping] of [
    [/Subagents section.*poteto-agent.*generalPurpose.*cloud agent.*worker-roles\.md.*Orca Workers.*--worktree new-child/, mappings[0]],
    [/control-ui.*control-cli.*cursor-team-kit.*embedded browser.*orca-cli.*workspace commands/, mappings[1]],
    [/\/deslop.*cursor-team-kit.*skills\/unslop\/SKILL\.md.*skills\/no-comments\/SKILL\.md/, mappings[2]],
    [/\/loop.*Bugbot.*wakeups.*automations.*sleep.*Cursor-cloud-only/, mappings[3]],
    [/todolist.*AskQuestion.*Non-negotiables.*checklist.*question tool.*orca-dispatch/, mappings[4]],
    [/Markdown docs only.*poteto-mode\/worker\.md.*Opening a PR/, mappings[5]]
  ] as const) assert.match(mapping, pattern)
  assert.match(content, /\*\*bug-fix\*\* — You own this task\. Plan, review, verify\./)
  assert.match(content, /\*\*refactoring\*\* — You own the contract\. The structure changes\./)
  assert.ok(content.includes('## Playbooks (Lead-facing)'))
  assert.ok(content.includes('## Workflow Skills'))
  assert.ok(content.includes('## Close Calls'))
  assert.ok(content.includes('## Principles'))
  assert.ok(content.includes('skills/principle-prove-it-works/SKILL.md'))

  writeFileSync(catalogPath, content.replace('gen=4', 'gen=3'))
  assert.equal(ensureCatalogUpToDate(libraryDir, meta).content, content)

  // Delete CATALOG.md and verify ensureCatalogUpToDate self-heals it
  rmSync(catalogPath)
  assert.equal(existsSync(catalogPath), false)
  const healed = ensureCatalogUpToDate(libraryDir, meta)
  assert.equal(healed.exists, true)
  assert.equal(healed.upToDate, true)
  assert.equal(healed.content, content)
  assert.equal(existsSync(catalogPath), true)
})

test('checks pstack references accurately and ignores bare external skill names', () => {
  const home = makeTempHome()
  ensureLibraryBootstrapped({ home })
  const libraryDir = join(home, '.pstack', 'current')

  const sampleDoc = [
    'Use `skills/in-your-own-words` and `skills/principle-prove-it-works/SKILL.md`.',
    'Frontend binds `impeccable` and `agent-reach`.',
    'Broken wrong dir: `principles/principle-prove-it-works`.',
    'Broken missing skill: `skills/does-not-exist/SKILL.md`.',
    'Template placeholder ignored: `skills/<name>/SKILL.md`.',
    'Playbook ok: `playbooks/bug-fix.md`.'
  ].join('\n')

  const report = checkMarkdownRefs('SKILL.md', sampleDoc, libraryDir)
  assert.equal(report.checkedCount, 5)
  assert.equal(report.issues.length, 2)
  assert.equal(report.issues[0].rawRef, 'principles/principle-prove-it-works')
  assert.equal(report.issues[0].suggestion, 'skills/principle-prove-it-works/SKILL.md')
  assert.equal(report.issues[1].rawRef, 'skills/does-not-exist/SKILL.md')
})

test('parses worker-roles routing table and builds full panel state', () => {
  const home = makeTempHome()
  const dispatchDir = join(home, '.agents', 'skills', 'orca-dispatch')
  mkdirSync(join(dispatchDir, 'references'), { recursive: true })
  writeFileSync(
    join(dispatchDir, 'SKILL.md'),
    '# Orca Dispatch\nUse `skills/arena` and `skills/principle-prove-it-works/SKILL.md`.\n',
    'utf8'
  )
  writeFileSync(
    join(dispatchDir, 'references', 'worker-roles.md'),
    [
      '# Worker Roles',
      '',
      '## Routing Table',
      '',
      '| Role / Lane | Primary | Backup |',
      '|---|---|---|',
      '| **Scout** | **AG** · `xxx` · `low` | **CX** · `xxx` · `low` |',
      '| **Build** | **DS** · `xxx` · `high` | — |',
      ''
    ].join('\n'),
    'utf8'
  )

  const parsed = parseRoutingTable(readFileSync(join(dispatchDir, 'references', 'worker-roles.md'), 'utf8'))
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].lane, 'Scout')

  const state = buildState({ home })
  assert.equal(state.dispatch.skillFile.exists, true)
  assert.equal(state.dispatch.rolesFile.exists, true)
  assert.equal(state.dispatch.routingRows.length, 2)
  assert.equal(state.check.issues.length, 0)
  assert.equal(state.catalog.exists, true)
  assert.equal(state.catalog.upToDate, true)

  const directCheck = checkDispatchReferences(join(home, '.pstack', 'current'), { home })
  assert.equal(directCheck.issues.length, 0)
  const directDispatch = readDispatchStatus({ home })
  assert.equal(directDispatch.routingRows.length, 2)
  assert.equal(pstackDocumentPath('skill', home), join(dispatchDir, 'SKILL.md'))
  assert.equal(pstackDocumentPath('roles', home), join(dispatchDir, 'references', 'worker-roles.md'))
  assert.equal(pstackDocumentPath('catalog', home), join(home, '.pstack', 'current', CATALOG_FILENAME))
  assert.throws(() => pstackDocumentPath('../secret' as 'skill', home), /未知的 pstack 文档/)
})

test('incremental sync downloads only changed blobs, rebuilds CATALOG.md, and keeps old version on truncated tree', async () => {
  const home = makeTempHome()
  const boot = ensureLibraryBootstrapped({ home })
  const existingRel = 'skills/poteto-mode/SKILL.md'
  const existingBlob = boot.blobs[existingRel]
  assert.ok(existingBlob)

  // 1) Truncated tree must fail safely and preserve existing library
  const truncatedFetch = (async (url: string | URL) => {
    const s = String(url)
    if (s.includes('/commits')) {
      return new Response(JSON.stringify([{ sha: 'newsha1111111111111111111111111111111111' }]), {
        status: 200,
        headers: { etag: '"etag-1"' }
      })
    }
    return new Response(JSON.stringify({ truncated: true, tree: [] }), { status: 200 })
  }) as typeof fetch

  const failedRes = await syncUpstream({ home, force: true, fetchFn: truncatedFetch })
  assert.equal(failedRes.ok, false)
  assert.equal(failedRes.meta.sha, boot.sha)
  assert.equal(failedRes.meta.lastCheckedAt, boot.lastCheckedAt)
  assert.ok(failedRes.meta.lastError)

  // 2) Incremental blob diff: reuse existing poteto-mode SKILL.md, add new skill, rebuild CATALOG.md
  let rawFetchCount = 0
  const okFetch = (async (url: string | URL) => {
    const s = String(url)
    if (s.includes('/commits')) {
      return new Response(JSON.stringify([{ sha: 'newsha2222222222222222222222222222222222' }]), {
        status: 200,
        headers: { etag: '"etag-2"' }
      })
    }
    if (s.includes('/git/trees/')) {
      return new Response(
        JSON.stringify({
          truncated: false,
          tree: [
            { path: 'pstack/skills/poteto-mode/SKILL.md', type: 'blob', sha: existingBlob },
            { path: 'pstack/skills/poteto-mode/worker.md', type: 'blob', sha: 'changed-worker' },
            { path: 'pstack/skills/poteto-mode/playbooks/bug-fix.md', type: 'blob', sha: 'pb-1' },
            { path: 'pstack/skills/brand-new/SKILL.md', type: 'blob', sha: 'new-skill-1' },
            { path: 'pstack/plugin.json', type: 'blob', sha: 'pj-1' }
          ]
        }),
        { status: 200 }
      )
    }
    rawFetchCount++
    if (s.endsWith('plugin.json')) return new Response(JSON.stringify({ version: '0.16.0' }), { status: 200 })
    if (s.endsWith('brand-new/SKILL.md')) {
      return new Response('---\nname: brand-new\ndescription: Fresh upstream skill. Extra details.\n---\nBody', {
        status: 200
      })
    }
    return new Response('# Updated doc\n', { status: 200 })
  }) as typeof fetch

  const okRes = await syncUpstream({ home, force: true, fetchFn: okFetch })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.updated, true)
  assert.equal(okRes.reused, 1)
  assert.equal(okRes.downloaded, 4)
  assert.equal(rawFetchCount, 4)
  assert.ok(okRes.removed > 100)
  assert.equal(okRes.meta.version, '0.16.0')
  assert.equal(okRes.meta.etag, '"etag-2"')

  const nextCatalog = readFileSync(join(home, '.pstack', 'current', CATALOG_FILENAME), 'utf8')
  assert.ok(nextCatalog.includes('version=0.16.0'))
  assert.ok(nextCatalog.includes('brand-new'))
  assert.ok(renderCatalogMarkdown(join(home, '.pstack', 'current'), okRes.meta).includes('bug-fix'))
})

test('exposes opt-in skills with bilingual metadata and protects edited and unmanaged files', () => {
  const home = makeTempHome()
  ensureLibraryBootstrapped({ home })
  const root = join(home, '.pstack')
  const upstream = join(root, 'current', 'skills', 'new-method')
  mkdirSync(upstream, { recursive: true })
  writeFileSync(join(upstream, 'SKILL.md'),
    '---\r\nname: new-method\r\ndescription: Future upstream method. Details follow.\r\n' +
    'disable-model-invocation: true\r\n---\r\n\r\n# Original instructions\r\nkeep disable-model-invocation: true\r\n')

  const state = readExposedSkills(home)
  assert.deepEqual(state.enabledSkills, [])
  assert.deepEqual(state.skills.find((skill) => skill.name === 'new-method'), {
    name: 'new-method',
    description: 'Future upstream method. Details follow.',
    firstSentence: 'Future upstream method.',
    relPath: 'skills/new-method/SKILL.md',
    category: 'other',
    zhTitle: 'new-method',
    zhSummary: 'Future upstream method.'
  })
  assert.equal(state.skills.find((skill) => skill.name === 'tdd')?.zhTitle, '测试驱动开发')
  assert.ok(state.skills.every(({ name }) =>
    !name.startsWith('principle-') && !['poteto-mode', 'poteto-help', 'setup-pstack'].includes(name)))

  const target = (name: string) => join(home, '.agents', 'skills', name, 'SKILL.md')
  mkdirSync(join(target('teach'), '..'), { recursive: true })
  writeFileSync(target('teach'), 'user-owned file')
  const skipped = applyExposedSkills(home, ['new-method', 'tdd', 'teach', 'poteto-mode'])
  assert.ok(skipped.some((entry) => entry.includes('teach（已有用户文件）')))
  assert.ok(skipped.some((entry) => entry.includes('poteto-mode')))
  assert.equal(existsSync(target('poteto-mode')), false)
  assert.equal(readFileSync(target('teach'), 'utf8'), 'user-owned file')

  const content = readFileSync(target('new-method'), 'utf8')
  assert.match(content, /^---\nname: new-method\ndescription: Future upstream method\. Details follow\.\n---\n\nOrca:/)
  assert.match(content, /~\/\.pstack\/current\/skills\/new-method\/.*worker-roles\.md/)
  assert.match(content, /\n# Original instructions\nkeep disable-model-invocation: true\n/)
  const manifest = JSON.parse(readFileSync(join(root, 'exposed.json'), 'utf8'))
  assert.equal(manifest.hashes['new-method'], createHash('sha256').update(content).digest('hex'))
  const enabled = readExposedSkills(home)
  assert.deepEqual(enabled.enabledSkills, ['new-method', 'tdd'])
  assert.equal(enabled.characterCount, content.length + readFileSync(target('tdd'), 'utf8').length)

  writeFileSync(target('new-method'), 'user changes')
  assert.deepEqual(readExposedSkills(home).modifiedByUser, ['new-method'])
  assert.deepEqual(applyExposedSkills(home, ['new-method', 'tdd']), ['new-method（用户已修改）'])
  assert.deepEqual(applyExposedSkills(home, []), ['new-method（用户已修改）'])
  assert.equal(readFileSync(target('new-method'), 'utf8'), 'user changes')
  assert.equal(readFileSync(target('teach'), 'utf8'), 'user-owned file')
  assert.equal(existsSync(target('tdd')), false)
  assert.deepEqual(readExposedSkills(home).enabledSkills, [])
})

test('refreshes enabled skills after an upstream update and preserves local edits', async () => {
  const home = makeTempHome()
  const meta = ensureLibraryBootstrapped({ home })
  applyExposedSkills(home, ['tdd', 'teach'])
  const exposedDir = join(home, '.agents', 'skills')
  const edited = join(exposedDir, 'teach', 'SKILL.md')
  writeFileSync(edited, 'local instructions')
  const posts: unknown[] = []
  const orca = {
    log: () => {},
    panels: { post: (_event: string, state?: unknown) => posts.push(state) }
  }
  const fetchFn = (async (url: string | URL) => {
    const path = String(url)
    if (path.includes('/commits')) return Response.json([{ sha: 'updated-upstream' }])
    if (path.includes('/git/trees/')) {
      const blobs = [
        'skills/poteto-mode/SKILL.md',
        'skills/poteto-mode/worker.md',
        'skills/poteto-mode/playbooks/bug-fix.md',
        'skills/teach/SKILL.md'
      ].map((path) => ({ path: 'pstack/' + path, sha: meta.blobs[path], type: 'blob' }))
      return Response.json({ tree: [...blobs, { path: 'pstack/skills/tdd/SKILL.md', sha: 'new-tdd', type: 'blob' }] })
    }
    assert.ok(path.endsWith('/skills/tdd/SKILL.md'))
    return new Response('---\nname: tdd\ndescription: Updated test workflow.\ndisable-model-invocation: true\n---\nUpdated instructions.')
  }) as typeof fetch

  const state = await runSyncAndRefresh(orca, true, { home, fetchFn })
  assert.equal(state.sha, 'updated-upstream')
  assert.match(readFileSync(join(exposedDir, 'tdd', 'SKILL.md'), 'utf8'), /Updated instructions/)
  assert.equal(readFileSync(edited, 'utf8'), 'local instructions')
  assert.deepEqual(state.exposed.modifiedByUser, ['teach'])
  assert.match(state.notice ?? '', /已跳过：teach/)
  assert.deepEqual(posts, [state])
})
