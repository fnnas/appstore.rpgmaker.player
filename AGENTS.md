# 仓库开发规范

## 项目结构

- `app/` 包含 Bun 服务、游戏识别、飞牛授权、存档和翻译。`app/public/` 包含游戏库页面、游戏工具和浏览器中的隔离运行器。`app/ui/config` 注册飞牛桌面入口和文件打开方式。
- `package/` 保存 FPK 元数据、生命周期脚本、图标和应用中心文案。`scripts/build.py` 负责打包。`test/` 放自动化测试，`docs/` 放使用和开发文档。

## 构建与开发

- 使用 `bun install --frozen-lockfile` 按 `bun.lock` 安装依赖，`bun test` 运行自动化测试。飞牛通过 `package/cmd/main` 启动服务，服务使用 `RPG_SOCKET`、`TRIM_API_TOKEN` 和飞牛提供的数据共享目录。
- 使用 `python scripts/build.py` 生成 `dist/` 下的 FPK 和 SHA-256 文件。构建脚本使用 Python 3 标准库并校验固定版本的依赖。离线构建参数见 [构建与验证](docs/development.md)。
- `.github/workflows/main.yml` 运行回归测试、浏览器冒烟测试和 FPK 检查，并将未签名安装包上传为 Actions 产物。修改工作流后用 `actionlint .github/workflows/main.yml` 检查。
- 在飞牛端使用 `bunjs` 提供的 `/var/apps/bunjs/target/bin/bun`，最低版本为 `1.3.9`。包名固定为 `appstore.rpgmaker.player`，发布时在 `package/manifest` 更新版本，并核对安装包的名称和清单。
- 使用 LF 换行。JavaScript、JSON 和 HTML 使用两个空格缩进，Python 和 Shell 使用四个空格。JavaScript 沿用双引号、分号和 `camelCase`，Python 使用 `snake_case`。

## 飞牛集成与游戏数据

- 默认经 `/app/appstore-rpgmaker-player` 和 `app.sock` 接入统一网关。独立 HTTP 监听由用户显式启用。
- 文件管理器右键打开和游戏库添加目录共用识别、授权和去重逻辑。识别时兼顾 `package.json` 的入口和常见 Web 布局。MV 和 MZ 进入游玩流程，识别到其他引擎时说明其版本及支持状态。
- 保留飞牛账号、目录和文件权限检查，以及浏览器运行器的隔离。游戏原目录用于读取资源，游玩进度按账号保存到应用数据目录。导入原生存档须保留原文件。

## 界面文案

- 通用功能直接用功能名称。`MTool` 用于专属兼容入口、专用格式和对应的使用说明。
- 应用中心简介位于 `package/i18n/` 的 `zh-CN`、`zh-TW` 和 `en`。修改时同步更新三种语言的 `[manifest]` 段，`package/manifest` 通过 `desc=${manifest.desc}` 引用简介。

## 测试与截图

- 后端回归测试放在 `test/player.test.js`，游戏运行时和工具回归测试放在 `test/runtime-tools.test.js`，小型测试样本放在 `test/fixtures/`。界面、游玩和存档流程用 `bun run test:browser` 验证。可用 `RPG_CHROMIUM` 指定浏览器程序。
- 用 `bun run test:fpk` 检查安装包，用 `bun run test:nas` 检查实际 NAS 上已安装的应用。所需环境变量见 [构建与验证](docs/development.md)。
- 验证报告注明覆盖 MV 还是 MZ，并记录所用环境。模拟网关和样本测试用于回归，飞牛授权、右键打开及升级后的数据访问在实际 NAS 上验收。
- 桌面 MTool 优先使用已保存的截图和离线样本。启动桌面应用前以用户的授权为准。
- 按用户要求截图。在 `tmp/` 下存放界面参考图和验证产物，成组的参考图用 Markdown 索引。测试依赖随本项目的开发依赖安装。

## Markdown、提交与拉取请求

- 标题、段落、列表和代码块之间保留空行。提交正文按文件路径分组，路径独占一行，随后空行再列变更。
- 提交标题使用 `<type>: <中文变更摘要>`，正文先说明变更后的行为，再按仓库相对路径记录具体操作。条目使用 `- <主题> <动作>：<具体变化>`，动作选用「新增」「修改」「修复」或「删除」。
- 将验证结果放在拉取请求或工作报告。界面变更有截图时可附在报告中。提交前检查改动范围，按目标文件暂存。
