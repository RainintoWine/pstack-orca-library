import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  Collapsible,
  Heading,
  IconButton,
  Input,
  KeyValue,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  type PanelContext
} from 'orca'
import type { PstackDocumentId, DispatchFileInfo } from './dispatch.ts'
import type { SkillCategory } from './exposed.ts'
import type { PstackPanelState } from './protocol.ts'

const panelState = atom<PstackPanelState | null>(null)
const busy = atom<string | null>(null)
const localError = atom<string | null>(null)
const activeTab = atom('pstack.tab', 'overview', { persist: 'plugin' })
const keyword = atom('')
const category = atom('all')

const categoryLabels: Record<SkillCategory, string> = {
  chat: '日常对话（推荐）',
  understand: '理解与沉淀',
  review: '审查与验证',
  build: '工程与编排',
  other: '上游新增（待翻译）'
}
const categoryOptions = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '已注入' },
  ...Object.entries(categoryLabels).map(([value, label]) => ({ value, label }))
]

function applyState(next: PstackPanelState): void {
  set(panelState, next)
  set(localError, null)
}

async function runAction(label: string, fn: () => Promise<PstackPanelState>): Promise<void> {
  if (read(busy)) return
  set(busy, label)
  set(localError, null)
  try {
    applyState(await fn())
  } catch (err) {
    set(localError, err instanceof Error ? err.message : String(err))
  } finally {
    set(busy, null)
  }
}

function refresh() {
  return runAction('体检中…', () => plugin.request('pstack.state'))
}

function sync() {
  return runAction('同步中…', () => plugin.request('pstack.sync', { force: true }))
}

function snapshotTime(iso: string): string {
  const at = Date.parse(iso)
  return Number.isFinite(at)
    ? '同步于 ' + new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(at)
    : '暂无同步时间'
}

function Timestamp({ iso }: { iso: string | null }) {
  const at = iso ? Date.parse(iso) : NaN
  return Number.isFinite(at) ? <RelativeTime at={at} format="short" muted /> : <Text muted>—</Text>
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('pstack.updated', (next) => applyState(next)))
  void plugin
    .request('pstack.state')
    .then((next) => applyState(next))
    .catch((err) => set(localError, err instanceof Error ? err.message : String(err)))
}

async function openDocument(id: PstackDocumentId): Promise<void> {
  if (read(busy)) return
  set(busy, '正在弹出文档…')
  set(localError, null)
  try {
    await plugin.request('pstack.openDocument', { id })
  } catch (err) {
    set(localError, err instanceof Error ? err.message : String(err))
  } finally {
    set(busy, null)
  }
}

function DispatchDocument({ id, title, relativePath, file, disabled }: {
  id: PstackDocumentId
  title: string
  relativePath: string
  file: DispatchFileInfo
  disabled: boolean
}) {
  return (
    <Stack gap="xs">
      <Button icon="open-external" variant="ghost" size="sm" tooltip={'弹出 ' + file.name}
        disabled={disabled || !file.exists} onPress={() => openDocument(id)}>
        {title}
      </Button>
      <Row gap="xs" align="center" wrap>
        <Text size="xs" muted>{relativePath}</Text>
        {file.exists ? <Timestamp iso={file.mtimeIso} /> : <Badge tone="danger">文件缺失</Badge>}
      </Row>
    </Stack>
  )
}

function Overview({ state, disabled }: { state: PstackPanelState; disabled: boolean }) {
  const { counts, dispatch, check, exposed } = state
  const stats = [
    { label: 'Playbooks', count: counts.playbooks },
    { label: 'Workflow Skills', count: counts.skills },
    { label: 'Principles', count: counts.principles }
  ]
  return (
    <Stack gap="sm">
      <Collapsible
        title="更新与同步"
        description={(state.source === 'bundled' ? '内置离线快照' : '上游快照') + ' · ' + snapshotTime(state.syncedAt)}
      >
        <Stack gap="sm">
          <Row gap="xs" justify="between" align="center" wrap>
            <Text size="sm">上次成功同步</Text><Timestamp iso={state.syncedAt} />
          </Row>
          <Row gap="xs" justify="between" align="center" wrap>
            <Text size="sm">上次检查上游</Text><Timestamp iso={state.lastCheckedAt} />
          </Row>
          <Row gap="xs" justify="between" align="center" wrap>
            <Text size="sm">快照版本</Text><Code>v{state.version} · {state.shortSha}</Code>
          </Row>
          <Stack gap="xs">
            <Text size="xs" muted>本地快照目录</Text>
            <Text size="xs">{state.libraryDir}</Text>
          </Stack>
          <Row gap="xs" wrap>
            <Button size="sm" tone="accent" disabled={disabled} onPress={sync}>立即同步上游</Button>
            <Button size="sm" variant="outline" disabled={disabled} onPress={refresh}>重新体检</Button>
          </Row>
          {exposed.untranslatedSkills.length > 0 ? (
            <Callout tone="warning" title={'上游新增 ' + exposed.untranslatedSkills.length + ' 项待补充中文翻译'}>
              <Text size="xs">{exposed.untranslatedSkills.join('、')}</Text>
            </Callout>
          ) : null}
        </Stack>
      </Collapsible>

      <Box background="muted" radius="md" padding="sm" direction="column" gap="xs">
        {stats.map(({ label, count }) => (
          <Row key={label} gap="xs" align="center" justify="between" wrap>
            <Text muted size="sm">{label}</Text>
            <Text weight="semibold" size="sm">{count}</Text>
          </Row>
        ))}
        <Separator />
        <Row gap="xs" align="center" justify="between" wrap>
          <Text muted size="sm">对话注入</Text>
          <Text weight="semibold" size="sm">{exposed.enabledSkills.length} 项</Text>
        </Row>
      </Box>

      <Card title="编队总控">
        <Stack gap="sm">
          <DispatchDocument id="skill" title="编队调度规则" relativePath="orca-dispatch/SKILL.md"
            file={dispatch.skillFile} disabled={disabled} />
          <DispatchDocument id="roles" title="岗位与模型路由" relativePath="references/worker-roles.md"
            file={dispatch.rolesFile} disabled={disabled} />
          {check.issues.length > 0 ? (
            <Callout tone="danger" title={'路径体检发现 ' + check.issues.length + ' 处失效引用'}>
              <Stack gap="xs">
                {check.issues.map((issue, index) => (
                  <Text key={index} size="xs">
                    {issue.sourceFile}:{issue.line} → {issue.rawRef}
                    {issue.suggestion ? '（建议改为 ' + issue.suggestion + '）' : '（本地库中不存在）'}
                  </Text>
                ))}
              </Stack>
            </Callout>
          ) : (
            <Text tone="success" size="xs">路径体检通过 · 已核对 {check.checkedCount} 处引用</Text>
          )}

          <Collapsible title="实时模型路由" description={dispatch.routingRows.length + ' 条岗位路由'}>
            <Stack gap="xs">
              {dispatch.routingRows.length === 0 ? <Text muted size="sm">未读取到路由</Text> : null}
              {dispatch.routingRows.map(({ lane, primary, backup }, index) => (
                <Stack key={lane + '-' + index} gap="xs">
                  {index > 0 ? <Separator /> : null}
                  <Text weight="semibold" size="sm">{lane.replaceAll('`', '')}</Text>
                  <Text muted size="xs">主路由</Text>
                  <Text size="sm">{primary.replaceAll('`', '') || '—'}</Text>
                  <Text muted size="xs">备用路由</Text>
                  <Text size="sm">{backup.replaceAll('`', '') || '—'}</Text>
                </Stack>
              ))}
            </Stack>
          </Collapsible>
        </Stack>
      </Card>


    </Stack>
  )
}

function Skills({ state, disabled }: { state: PstackPanelState; disabled: boolean }) {
  const { skills, enabledSkills, characterCount, modifiedByUser, untranslatedSkills } = state.exposed
  const query = read(keyword).trim().toLowerCase()
  const filter = read(category)
  const enabled = new Set(enabledSkills)
  const filtered = skills.filter((skill) => {
    const matchesCategory = filter === 'all' || filter === skill.category ||
      (filter === 'enabled' && enabled.has(skill.name))
    const matchesQuery = [skill.name, skill.zhTitle, skill.zhSummary, skill.description]
      .some((field) => field.toLowerCase().includes(query))
    return matchesCategory && matchesQuery
  })

  const isFiltered = Boolean(query) || filter !== 'all'
  const selectedCount = filtered.filter((skill) => enabled.has(skill.name)).length

  function updateSelection(names: string[], checked: boolean) {
    const next = new Set(enabledSkills)
    for (const name of names) {
      if (checked) next.add(name)
      else next.delete(name)
    }
    return runAction('更新对话注入…', () => plugin.request('pstack.expose', { skills: [...next] }))
  }

  return (
    <Stack gap="sm">
      <Text size="xs" muted>
        注入后，普通对话可按需使用这些技能。
      </Text>
      <Row><Badge tone="accent">对话注入 {enabledSkills.length} / {skills.length} 项 · 约 {characterCount.toLocaleString()} 字符</Badge></Row>

      {modifiedByUser.length > 0 ? (
        <Callout tone="warning" title="已保留手动修改的注入文件">
          <Text size="xs">{modifiedByUser.join('、')}</Text>
        </Callout>
      ) : null}

      {untranslatedSkills.length > 0 ? (
        <Callout tone="warning" title={'上游新增 ' + untranslatedSkills.length + ' 项待补充中文翻译'}>
          <Text size="xs">以下新技能暂显示上游英文原句：{untranslatedSkills.join('、')}</Text>
        </Callout>
      ) : null}

      <Stack gap="xs">
        <Input label="搜索技能" labelHidden type="search" placeholder="搜索技能名称或简介"
          value={read(keyword)} onChange={(value) => set(keyword, value)} />
        <Select label="技能分类" value={filter} options={categoryOptions}
          onChange={(value) => set(category, value)} />
      </Stack>

      {filtered.length > 0 ? (
        <Row gap="xs" align="center" wrap>
          <Button size="sm" variant="outline" disabled={disabled || selectedCount === filtered.length}
            onPress={() => updateSelection(filtered.map((skill) => skill.name), true)}>
            {isFiltered ? '全选筛选结果' : '全选'}
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled || selectedCount === 0}
            onPress={() => updateSelection(filtered.map((skill) => skill.name), false)}>
            {isFiltered ? '取消勾选筛选结果' : '取消全选'}
          </Button>
          {isFiltered ? <Text size="xs" muted>{filtered.length} 条结果</Text> : null}
        </Row>
      ) : <Text muted size="sm">没有符合条件的技能</Text>}
      {filtered.map((skill) => (
        <Box key={skill.name} border radius="md" padding="sm" direction="column" gap="xs">
          <Row justify="between" align="center" gap="xs" wrap>
            <Text weight="semibold">{skill.zhTitle}</Text>
            <Switch label={'在对话中注入 ' + skill.name} checked={enabled.has(skill.name)} disabled={disabled}
              onChange={(checked) => updateSelection([skill.name], checked)} />
          </Row>
          <Row align="center" gap="xs" wrap>
            <Code>{skill.name}</Code>
            <Badge>{categoryLabels[skill.category]}</Badge>
          </Row>
          <Text size="sm">{skill.zhSummary}</Text>
          <Text size="xs" muted>{skill.firstSentence}</Text>
        </Box>
      ))}
    </Stack>
  )
}

function Catalog({ state, disabled }: { state: PstackPanelState; disabled: boolean }) {
  const { catalog } = state
  return (
    <Stack gap="sm">
      <KeyValue label="CATALOG.md 状态" items={[
        { label: '路径', value: catalog.path, code: true },
        { label: '行数', value: catalog.exists ? catalog.lineCount : '缺失' },
        { label: '快照版本', value: 'v' + state.version },
        { label: '快照 SHA', value: state.sha, code: true }
      ]} />
      {catalog.exists ? (
        <Stack gap="xs">
          <Row justify="end">
            <Button size="sm" variant="ghost" icon="open-external" disabled={disabled}
              onPress={() => openDocument('catalog')}>弹出 CATALOG.md</Button>
          </Row>
          <Box maxHeight={460} scroll="y" border radius="md" padding="sm">
            <Markdown content={catalog.content} />
          </Box>
        </Stack>
      ) : <Text muted>CATALOG.md 缺失</Text>}
    </Stack>
  )
}

export default function Panel() {
  const state = read(panelState)
  const currentBusy = read(busy)
  const err = read(localError)

  if (!state) {
    return err ? (
      <Stack gap="sm">
        <Callout tone="danger" title="无法读取 pstack 状态"><Text size="xs">{err}</Text></Callout>
        <Button size="sm" disabled={Boolean(currentBusy)} onPress={refresh}>重试</Button>
      </Stack>
    ) : <Spinner label="正在加载 pstack 状态" />
  }

  let status = '已就绪'
  if (state.lastError) status = '同步异常'
  if (state.check.issues.length) status = '发现 ' + state.check.issues.length + ' 处断链'
  if (!state.dispatch.skillFile.exists || !state.dispatch.rolesFile.exists) status = '编队文件缺失'

  return (
    <Stack gap="sm">
      <Row gap="xs" align="center" justify="between" wrap>
        <Heading level={2}>pstack 方法库</Heading>
        <Row gap="xs" align="center" wrap>
          <Badge>v{state.version}</Badge>
          <Badge tone={status === '已就绪' ? 'success' : 'warning'}>{status}</Badge>
          <IconButton size="sm" icon="check" label="快速体检" disabled={Boolean(currentBusy)} onPress={refresh} />
          <IconButton size="sm" icon="refresh" label="快速同步" disabled={Boolean(currentBusy)} onPress={sync} />
        </Row>
      </Row>

      {currentBusy || state.notice ? <Text tone="accent" size="xs">{currentBusy ?? state.notice}</Text> : null}
      {err || state.lastError ? (
        <Callout tone="danger" title={err ? '操作失败' : '同步异常'}>
          <Text size="xs">{err ?? state.lastError}</Text>
        </Callout>
      ) : null}

      <Tabs label="方法库导航" value={read(activeTab)} onChange={(value) => set(activeTab, value)}>
        <Tab value="overview" label="总览"><Overview state={state} disabled={Boolean(currentBusy)} /></Tab>
        <Tab value="skills" label="对话注入"><Skills state={state} disabled={Boolean(currentBusy)} /></Tab>
        <Tab value="catalog" label="方法索引"><Catalog state={state} disabled={Boolean(currentBusy)} /></Tab>
      </Tabs>
    </Stack>
  )
}
