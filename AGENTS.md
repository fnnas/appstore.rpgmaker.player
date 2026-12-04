# 仓库开发规范

## 从哪里开始

| 路径 | 内容 |
| --- | --- |
| `app/` | Bun 服务、游戏识别、授权、存档和翻译 |
| `app/public/` | 游戏库、游戏工具和隔离运行器 |
| `app/ui/config` | 系统桌面入口和文件打开方式 |
| `package/` | FPK 清单、生命周期脚本、图标和应用中心文案 |
| `scripts/build.py` | 打包脚本 |
| `test/`、`docs/` | 测试与操作文档 |

## 构建与代码风格

- 使用 `bun install --frozen-lockfile` 安装依赖。通过 `bun test` 运行回归测试，通过 `python scripts/build.py` 生成 FPK。 [构建与测试](docs/development.md)
- NAS 使用 `bunjs` 提供的 `/var/apps/bunjs/target/bin/bun`，最低 Bun 版本为 1.3.9。`package/cmd/main` 设置 `RPG_SOCKET`，应用通过 `TRIM_API_TOKEN` 访问文件服务。
- 包名固定为 `appstore.rpgmaker.player`。发布时更新 `package/manifest` 的版本，核对 FPK 名称和清单。修改工作流后运行 `actionlint .github/workflows/main.yml`。
- 使用 LF 换行。JavaScript、JSON 和 HTML 使用两空格缩进，Python 和 Shell 使用四空格。JavaScript 沿用双引号、分号和 `camelCase`，Python 使用 `snake_case`。

## 系统入口与游戏数据

- 默认使用 `/app/appstore-rpgmaker-player` 和 `app.sock` 接入系统网关。独立 HTTP 监听需显式启用。
- 右键打开与主动添加目录共用识别、授权和去重逻辑。兼顾 `package.json` 和常见 Web 布局。MV、MZ 进入游玩流程，其他已识别引擎要显示版本及支持状态。
- 保留账号、目录和文件权限检查，以及浏览器运行器的隔离。原游戏目录用于读取资源。新进度按账号写到应用数据目录，导入时保留原存档。

## 界面文案

- 用实际功能名称标注通用功能。`MTool` 用于专属兼容入口、专用文件格式和对应的说明。
- 使用「系统」「系统桌面」「系统账号」等通用称呼。
- 界面词表在 `app/public/locales/`，应用中心文案在 `package/i18n/`。同一条文案的占位符须在各语言中一致。 [修改界面文案](docs/development.md#修改界面文案)

## 测试与截图

- 后端回归放在 `test/player.test.js`，运行时和游戏工具放在 `test/runtime-tools.test.js`，小型样本放在 `test/fixtures/`。测试依赖随本项目的开发依赖安装。
- 浏览器测试用 `bun run test:browser`，安装包检查用 `bun run test:fpk`。已安装应用通过 `bun run test:nas` 检查。验证报告注明所用环境及 MV、MZ 覆盖范围。
- 目录授权、右键打开和升级后的数据访问在实际 NAS 上验收。 [测试命令和参数](docs/development.md#选择要跑的测试)
- 按用户要求截图。桌面兼容性检查优先用既有截图和离线样本，启动桌面 MTool 前以用户授权为准。在 `tmp/` 放参考图和验证产物，为成组图片维护 Markdown 索引。

## Markdown 与提交

- 在标题、段落、列表和代码块之间留空行。用户手册按操作写，验证过程和覆盖范围放到对应的开发或兼容性文档。
- 提交标题采用 `<type>: <中文变更摘要>`。正文先写变更后的行为，再按仓库相对路径分组。路径独占一行，空一行后写 `- <主题> <动作>：<具体变化>`，动作使用「新增」「修改」「修复」或「删除」。
- 验证结果和截图放在拉取请求或工作报告中。提交前检查范围，按本次目标暂存文件。
