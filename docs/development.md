# 构建与测试

## 准备本地环境

在仓库根目录运行以下命令。开发测试使用 Bun 1.3.9 或更新版本。打包使用 Python 3，浏览器和真机测试另外需要 Node.js。

```sh
bun install --frozen-lockfile
bun test
```

应用中心安装包依赖 `bunjs`。启动时用 Bun 执行一段独立的 JavaScript，检查退出状态和成功标记。失败时依次尝试安装在 `/vol1/@appcenter/` 的 `nodejs_v22`、`nodejs_v24` 和 `nodejs_v26`。Node.js 22 需至少 `22.5`，才能运行 SQLite 翻译缓存。`player.log` 记录选用的运行时和探测输出。

## 构建安装包

```sh
python scripts/build.py
bun run test:fpk
```

输出位于 `dist/`，包括 `appstore.rpgmaker.player.<版本>.all.fpk` 和对应的 `.fpk.sha256`。版本取自 `package/manifest`。

构建脚本使用 Python 标准库打包并设置 Linux 文件权限。它会下载并校验固定版本的系统 Web SDK、RE2JS 和 LZ-String。离线构建可用 `--sdk`、`--re2-archive` 和 `--lz-string-archive` 指定同版本文件。

## 选择要跑的测试

| 验证目标 | 命令 |
| --- | --- |
| 游戏识别、存档、翻译和运行时工具 | `bun test` |
| Linux 启动脚本、运行时回退和 Unix Socket | `bun test/runtime-smoke.js` 或 `node --experimental-sqlite test/runtime-smoke.js` |
| MV、MZ 的游玩流程与浏览器界面 | `bun run test:browser` |
| FPK 校验、安装权限、入口、图标和应用中心文案 | `bun run test:fpk` |
| 已安装的应用和实际系统网关 | `bun run test:nas` |

### 浏览器测试

测试通过 Chromium 和模拟网关运行。可用 `RPG_CHROMIUM` 指定本机 Chromium 或 Edge 程序的路径，也可用项目里的 Playwright 安装 Chromium。
可用 `RPG_SERVER_RUNTIME` 指定服务端运行时的可执行文件路径，默认使用 `bun`。

```sh
node node_modules/playwright-core/cli.js install --only-shell chromium
bun run test:browser
```

### 真机测试

将 `RPG_NAS_URL` 设为系统页面的 HTTP(S) 地址，并提供 `RPG_NAS_USER` 和 `RPG_NAS_PASSWORD`。测试会核对已安装版本、网关健康状态和游戏库页面。默认检查清单中的版本，可用 `RPG_NAS_VERSION` 指定其他版本。也可以用 `RPG_CHROMIUM` 选择本机浏览器。

正式验收时，分别用真实的 MV、MZ Web 导出和 Windows 部署样本，检查目录授权、右键打开和升级后能否读取旧数据。

小型测试样本放在 `test/fixtures/`。完整游戏样本、临时日志和浏览器产物放在 `tmp/`。

## 修改界面文案

| 改哪里 | 文件位置 |
| --- | --- |
| 游戏库、菜单和提示 | `app/public/locales/` |
| 应用中心名称、简介和桌面入口标题 | `package/i18n/` |

当前语言为 `de-DE`、`en`、`es-ES`、`fr-FR`、`it-IT`、`ja-JP`、`ko-KR`、`ru-RU`、`zh-CN` 和 `zh-TW`。打包会同时生成应用中心使用的英文 `en-US` 文件。

1. 给静态 HTML 文案使用 `data-i18n`。脚本中用 `t()` 生成文字，需要跟随语言即时更新的 DOM 文案用 `localize()`。
2. 同步各语言的词条和占位符。语序可按目标语言调整。通过占位符插入游戏名、事件名和玩家填写的备注。
3. 使用「系统」「系统账号」「系统桌面」等通用称呼。运行 `bun test test/locale.test.js` 检查文案和占位符。

浏览器测试还会检查浏览器语言、系统切换语言和授权回调。

## GitHub Actions

推送 `dev` 或 `main`、提交拉取请求或手动运行时，会触发 `.github/workflows/main.yml`。工作流检查 Bun 和 Node.js 22、24、26 的启动行为，运行回归测试和 Chromium 测试，再构建并检查安装包。

在对应运行的 **Artifacts** 下载 `appstore.rpgmaker.player-unsigned`，其中有未签名 FPK 和 SHA-256 校验文件。
