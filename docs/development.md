# 构建与验证

在仓库根目录执行以下命令。飞牛部署使用 `/var/apps/bunjs/target/bin/bun`。

```sh
bun install --frozen-lockfile
bun test
python scripts/build.py
bun run test:fpk
```

构建脚本使用 Python 标准库生成 FPK、Linux 文件权限和 SHA-256 文件。默认下载并校验固定版本的飞牛 Web SDK、RE2JS 和 LZ-String。离线构建可使用 `--sdk`、`--re2-archive` 和 `--lz-string-archive` 指定同版本本地文件。

## 测试

| 命令 | 覆盖内容 |
| --- | --- |
| `bun test` | 游戏库、存档、翻译和运行时工具的回归测试。本地小型样本放在 `test/fixtures/`。 |
| `bun run test:browser` | 用 Chromium 和模拟飞牛网关验证 MV／MZ 的游玩、存档、游戏工具和界面。`playwright-core` 随开发依赖安装，可用 `RPG_CHROMIUM` 指定已安装的 Chromium 或 Edge。 |
| `bun run test:fpk` | 检查当前版本安装包的校验值、清单、权限、入口、图标和应用中心文案。可追加 FPK 路径。 |
| `bun run test:nas` | 读取指定 NAS 的应用中心版本，检查统一网关和游戏库界面。设置 `RPG_NAS_URL`、`RPG_NAS_USER` 和 `RPG_NAS_PASSWORD`。如需检查其他版本，可设置 `RPG_NAS_VERSION`。 |

正式兼容性验收使用 MV 和 MZ 的真实 Web 导出和 Windows 部署样本，检查飞牛授权、右键打开和升级后的数据访问。临时日志、浏览器产物和完整游戏样本存放在 `tmp/`。

## GitHub Actions

工作流在推送 `dev` 或 `main`、提交拉取请求或手动运行时触发。Ubuntu runner 使用 Bun 1.3.9 运行回归测试，使用 Playwright 安装的 Chromium 运行 MV／MZ 浏览器测试，再构建并检查安装包。

成功后，可从对应运行的 Artifacts 下载未签名 FPK 和 SHA-256 文件。真机检查继续使用测试表中的 `bun run test:nas`。
