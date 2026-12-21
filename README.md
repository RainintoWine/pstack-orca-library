# pstack-orca-library

把 Lauren Tan（`@poteto`）的开源 [`pstack`](https://github.com/cursor/plugins/tree/main/pstack)（MIT）同步到本机私有目录 `~/.pstack/current/` 的 Orca 插件，配合 `~/.agents/skills/orca-dispatch/` 一起用。

## 为什么这么做

上游 `pstack` 是为 Cursor 设计的，直接全局安装会把 `poteto-mode`、`poteto-help`、`setup-pstack` 等入口技能和辅助脚本一起塞进来，容易和 Orca 自己的编排规则打架。

所以这里换了个简单的做法：

- **只存私有原文，不污染全局**：只同步 `.md`、`LICENSE`、`plugin.json` 和 `.cursor-plugin/plugin.json`，不拉上游 `.sh` 脚本，也不自动注册全局技能。
- **自动生成索引**：每次同步前自动生成 `~/.pstack/current/CATALOG.md`（包含 Playbooks、Workflow Skills、Close Calls、Principles），缺失或版本不对时启动自动重建。
- **角色分开**：Playbooks 给 Lead 看，Workflow Skills 和 Principles 按需给 Worker 引用；实际用哪个 harness、什么模型档位，全由 `orca-dispatch` 的路由表决定，和上游文档解耦。
- **安全增量同步**：带 6 小时检查间隔和 ETag，只下载有变化的 blob；先写 staging、校验并生成 `CATALOG.md`、原子切换目录，写完 `sync-meta.json` 才删备份。
- **按需外露技能**：平时留在 `~/.pstack/current/`，只在面板「对话注入」里勾了哪个，才复制哪个到 `~/.agents/skills/<name>/SKILL.md`；用 `~/.pstack/exposed.json` 记哈希，不覆盖你手动改过的文件，也不碰 `orca-dispatch` 和 `poteto-mode`。

## 目录结构

```text
~/.pstack/
├── current/                        # 上游纯 Markdown 原文 + 自动生成的 CATALOG.md
├── sync-meta.json                  # 版本、SHA、ETag、blob 清单和上次同步状态
└── exposed.json                    # 「对话注入」开关和已外露文件的 SHA-256

~/.agents/skills/
├── orca-dispatch/
│   ├── SKILL.md                    # 编队调度规则
│   └── references/worker-roles.md  # 岗位与模型路由表
└── <skill>/SKILL.md                # 可选：手动勾选外露的 Workflow Skills
```

首次启动如果本机还没有 `~/.pstack/current/`，会先用插件自带的 `snapshot/pstack/` 初始化一份。

## 路由表写法

插件会读取 `~/.agents/skills/orca-dispatch/references/worker-roles.md` 里 `## Routing Table` 下的三列表格（`Role / Lane` | `Primary` | `Backup`）。

Harness 简写只保留这三个（模型 ID 按自己本机配置填，`xxx` 是占位符）：

| Harness | 对应名称 |
| --- | --- |
| `AG` | `antigravity` |
| `DS` | `dsh` |
| `CX` | `codex` |

```markdown
## Routing Table

| Role / Lane | Primary | Backup |
| --- | --- | --- |
| Scout | `AG · xxx · low` | `DS · xxx · low` |
| Leap | `AG · xxx · medium` | `CX · xxx · medium` |
| Build | `CX · xxx · high` | `AG · xxx · high` |
| Blind-Review | `DS · xxx · high` | `CX · xxx · high` |
```

## 面板和命令

右侧栏面板有三个标签页：

- **总览**：看版本、同步状态、数量统计（Playbooks / Workflow Skills / Principles / 对话注入），点开 `SKILL.md` 和 `worker-roles.md`，以及看路径体检和实时路由表。
- **对话注入**：搜索、按分类筛选，按需把单个或多个 Workflow Skill 放到 `~/.agents/skills/` 里。
- **方法索引**：预览或弹出 `~/.pstack/current/CATALOG.md`。

两条命令（状态栏 `pstack` 点击执行 `pstack.status`）：

- `pstack.sync`：立即检查并同步上游，重建 `CATALOG.md`，顺便刷新未被手动改过的外露技能。
- `pstack.status`：查看当前版本、统计、索引和路径体检摘要。

路径体检会自动扫描 `SKILL.md` 和 `worker-roles.md` 中反引号里的 `pstack` 引用（`skills/poteto-mode/playbooks/<slug>.md`、`playbooks/<slug>`、`skills/<name>`、`principles/<name>`），检查文件是否真的在 `~/.pstack/current/` 里。

## 安装与校验

要求 Orca `>=1.4.248`。直接从 GitHub 安装：

```bash
orca plugin install RainintoWine/pstack-orca-library
```

或在 **Settings → Plugins** 搜索 `pstack-orca-library` 安装。

本地开发校验与安装：

```bash
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin install .
```

## 致谢

方法论原文来自 Lauren Tan（`@poteto`）的 [`cursor/plugins/tree/main/pstack`](https://github.com/cursor/plugins/tree/main/pstack)（MIT License）。
