import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { scanWorkflowSkills, type SkillSummary } from './catalog.ts'
import { getPstackPaths } from './sync.ts'

export type SkillCategory = 'chat' | 'understand' | 'review' | 'build' | 'other'

type SkillMetadata = { category: SkillCategory; zhTitle: string; zhSummary: string }
type ExposableSkill = SkillSummary & SkillMetadata
type ExposureManifest = { enabledSkills: string[]; hashes: Record<string, string> }

export type ExposedSkills = {
  skills: ExposableSkill[]
  enabledSkills: string[]
  characterCount: number
  modifiedByUser: string[]
  untranslatedSkills: string[]
}

const categoryOrder: Record<SkillCategory, number> = {
  chat: 0,
  understand: 1,
  review: 2,
  build: 3,
  other: 4
}

const metadata: Record<string, readonly [SkillCategory, string, string]> = {
  // 日常对话（推荐外露，纯沟通/思考/复盘，与 orca-dispatch 0 冲突）
  'in-your-own-words': ['chat', '复述需求', '用自己的话复述你理解的用户目标和真正要解决的问题。'],
  sharpen: ['chat', '深化提示词', '把任务做深而不是做大，然后重写提示词。'],
  reframe: ['chat', '换专业行话重构', '用本领域及相邻领域的专业术语重写问题描述。'],
  bro: ['chat', '说人话', '把上一条消息用完全不含黑话的大白话重新讲一遍。'],
  unslop: ['chat', '去 AI 腔', '删掉任何文字里的 AI 套话和水词，让表达更自然。'],
  teach: ['chat', '平白讲透', '结合运行机制与设计缘由，把一项工作讲到人真正听懂。'],
  ketchup: ['chat', '本对话进度速览', '用大白话和小图补齐自上次发言以来本对话的变化与待决项。'],
  'ketchup-video': ['chat', '短视频进度简报', '像 ketchup 一样汇报进展，但生成带字幕的幻灯片短视频。'],

  // 理解与沉淀
  how: ['understand', '讲清代码运作', '解释子系统架构、运行路径，以及代码归属和分层问题。'],
  why: ['understand', '追问设计缘由', '结合证据解释设计动机、历史取舍、回归原因或阈值依据。'],
  recall: ['understand', '跨对话找回上下文', '从历史聊天、实时状态和共享记录重建近期工作现状简报。'],
  reflect: ['understand', '提炼为技能改动', '从当前对话记录中挖掘可沉淀经验，落成对现有技能的具体修改。'],
  'technical-writing': ['understand', '技术写作规范', '按 Diátaxis 结构、清晰句式与受控英语标准撰写技术文档。'],

  // 审查、验证与防错
  'blast-radius': ['review', '查 Diff 外影响范围', '上线前查清改动在 Diff 之外可能连带破坏之处，并实跑证明安全。'],
  interrogate: ['review', '多模型对抗挑刺', '用对抗式审查挑代码或设计的漏洞，只保留实跑证明的缺陷。'],
  'no-comments': ['review', '清理废话注释', '派出 Comment Sicko 删除废话注释，并为声称的约束提供编码替代方案。'],
  'no-prose': ['review', '精简 Agent 散文文档', '审计给 Agent 看的文档，能写成代码/测试/lint 的就替换，其余盲测删减。'],
  'benchmark-checklist': ['review', '核查性能测试数字', '汇报或采信性能数字前，逐项核查瓶颈、调优、误差、可重复性与相关性。'],
  correct: ['review', '把反复犯的错固化防错', '找出 Agent 在本仓库反复犯的错，用架构/类型/lint/测试使其不再重犯。'],
  'show-me-your-work': ['review', '记录 TSV 决策日志', '为长跑或无人值守任务维护可审查的 TSV 决策日志（做法/原因/证据/结果）。'],
  'maintain-verification-skill': ['review', '维护端到端验证技能', '定期对照源码与实跑巡检项目验证技能和功能地图，修正漂移。'],
  'maintain-formal-verification-skill': ['review', '维护形式化验证技能', '代码变更后重新对齐形式化验证模型，区分失败是验证漂移还是代码 Bug。'],

  // 工程设计、编排与脚手架（日常建议留私库由 orca-dispatch 按需调）
  architect: ['build', '架构与数据结构定型', '写代码前先定核心类型、签名和模块边界，并在实现过程中持续把关。'],
  arena: ['build', '多模型赛马融合', '对同一任务并行派出 N 个候选方案，选出最佳基底并融合各家亮点。'],
  swarm: ['build', '并行扇出分片/竞速', '并行派出 N 个 Worker 分片干活或竞速，全部回收后汇总成一份报告。'],
  'figure-it-out': ['build', '设计可审计复杂流程', '无现成窄剧本适用时，为大型迁移或跨模块改动设计最小可审计流程。'],
  tdd: ['build', '测试驱动开发', '在明确要求 TDD 或存在低成本本地测试入口时，先写失败测试再实现修复。'],
  'typescript-best-practices': ['build', 'TypeScript 最佳实践', '为 .ts / .tsx 代码提供 TypeScript 工程与类型最佳实践。'],
  statechart: ['build', '状态机形式化检查', '用 TLC 检查 TLA+ 模型或检查 Lean 4 证明，并绘制 Mermaid 状态图。'],
  'create-verification-skill': ['build', '生成端到端验证技能', '为当前项目生成端到端验证技能，像真实用户一样驱动应用验证行为。'],
  'create-formal-verification-skill': ['build', '生成形式化验证技能', '为出错代价高、测试难覆盖的关键代码生成项目级形式化验证技能。'],
  'automate-me': ['build', '提炼个人专属模式', '把你的个人偏好与工作习惯提炼或更新为专属的 -mode 技能。'],
  'make-bot-ui': ['build', '构建 Grok Bot 界面', '构建一个通过按钮经 Webhook 唤醒 Grok Bot 的网页界面。']
}

function readManifest(path: string): ExposureManifest {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as ExposureManifest
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { enabledSkills: [], hashes: {} }
    }
    throw err
  }
}

function sha256(content: Uint8Array | string): string {
  return createHash('sha256').update(content).digest('hex')
}

function statIfPresent(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

function inspectSkill(target: string) {
  const directory = statIfPresent(dirname(target))
  if (!directory) return { kind: 'missing' } as const
  if (!directory.isDirectory()) return { kind: 'protected' } as const

  const stat = statIfPresent(target)
  if (!stat) return { kind: 'missing' } as const
  if (!stat.isFile() || stat.nlink > 1) return { kind: 'protected' } as const

  const bytes = readFileSync(target)
  return { kind: 'file', hash: sha256(bytes), characters: bytes.toString('utf8').length } as const
}

function isSkillName(name: string): boolean {
  return Boolean(name) && name !== '.' && name !== '..' && !/[/\\:\0]/.test(name)
}

function canManage(name: string): boolean {
  return isSkillName(name) && !['orca-dispatch', 'poteto-mode'].includes(name.toLowerCase())
}

function targetPath(home: string, name: string): string {
  return join(home, '.agents', 'skills', name, 'SKILL.md')
}

function exposedContent(name: string, upstream: string): string {
  const note = 'Orca: Resolve relative references from ~/.pstack/current/skills/' + name +
    '/. Follow orca-dispatch/references/worker-roles.md for routing and precedence.'
  const text = upstream.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (!header) return note + '\n\n' + text

  const metadata = header[1].split('\n')
    .filter((line) => !/^disable-model-invocation:[ \t]*true[ \t]*(?:#.*)?$/.test(line))
  return ['---', ...metadata, '---', '', note, '', text.slice(header[0].length).replace(/^\n+/, '')].join('\n')
}

function replaceAtomically(path: string, content: string): void {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

export function readExposedSkills(home: string): ExposedSkills {
  const paths = getPstackPaths(home)
  const manifest = readManifest(join(paths.root, 'exposed.json'))
  const untranslatedSkills: string[] = []
  const skills = scanWorkflowSkills(paths.current)
    .map((skill): ExposableSkill => {
      if (Object.hasOwn(metadata, skill.name)) {
        const [category, zhTitle, zhSummary] = metadata[skill.name]
        return { ...skill, category, zhTitle, zhSummary }
      }
      untranslatedSkills.push(skill.name)
      return { ...skill, category: 'other', zhTitle: skill.name, zhSummary: skill.firstSentence }
    })
    .sort((a, b) => categoryOrder[a.category] - categoryOrder[b.category] || a.name.localeCompare(b.name))
  const modifiedByUser: string[] = []
  let characterCount = 0
  const enabledSkills = new Set(manifest.enabledSkills)
  for (const [name, hash] of Object.entries(manifest.hashes)) {
    if (!canManage(name)) continue
    const file = inspectSkill(targetPath(home, name))
    if (file.kind === 'protected' || (file.kind === 'file' && file.hash !== hash)) {
      modifiedByUser.push(name)
    }
    if (file.kind === 'file' && enabledSkills.has(name)) characterCount += file.characters
  }
  return {
    skills,
    enabledSkills: [...enabledSkills],
    characterCount,
    modifiedByUser,
    untranslatedSkills
  }
}

export function applyExposedSkills(home: string, requested: string[]): string[] {
  const paths = getPstackPaths(home)
  const manifestPath = join(paths.root, 'exposed.json')
  const manifest = readManifest(manifestPath)
  const available = new Map(scanWorkflowSkills(paths.current).map((skill) => [skill.name, skill]))
  const enabledSkills: string[] = []
  const hashes = new Map(Object.entries(manifest.hashes))
  const selected = new Set(requested)
  const skipped: string[] = []
  for (const name of new Set([...selected, ...hashes.keys()])) {
    if (!canManage(name)) {
      if (selected.has(name)) skipped.push(name + '（保留名称或无效名称）')
      continue
    }

    const skill = selected.has(name) ? available.get(name) : undefined
    const trackedHash = hashes.get(name)
    if (!skill && !trackedHash) {
      if (selected.has(name)) skipped.push(name + '（上游技能不存在）')
      continue
    }

    const target = targetPath(home, name)
    const file = inspectSkill(target)
    if (file.kind === 'protected' || (file.kind === 'file' && file.hash !== trackedHash)) {
      skipped.push(name + (trackedHash ? '（用户已修改）' : '（已有用户文件）'))
      if (skill && manifest.enabledSkills.includes(name)) enabledSkills.push(name)
      continue
    }

    if (skill) {
      const upstream = readFileSync(join(paths.current, skill.relPath), 'utf8')
      const content = exposedContent(name, upstream)
      const hash = sha256(content)
      if (file.kind === 'missing') {
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' })
      } else if (file.hash !== hash) {
        replaceAtomically(target, content)
      }
      hashes.set(name, hash)
      enabledSkills.push(name)
    } else {
      if (file.kind === 'file') rmSync(target)
      hashes.delete(name)
    }
  }

  mkdirSync(paths.root, { recursive: true })
  replaceAtomically(manifestPath, JSON.stringify({ enabledSkills, hashes: Object.fromEntries(hashes) }, null, 2) + '\n')
  return skipped
}
