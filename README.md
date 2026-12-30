# Xsl Reader 移动版 · iPhone 15 Pro / iOS 18+（v1.1）

把 DSH 插件 `@local/dsh-xsl-reader` 的「右侧栏完整阅读模式」做成独立的 iPhone App：**离线可用、不依赖电脑或局域网**，并补上了原插件的 **Gitee 远端仓库同步（书库 + 校对 + 阅读进度）**。

![阅读界面](screenshots/10-reader-long.png)

## 当前状态

| 事项 | 状态 |
| --- | --- |
| 阅读器（书架 / 分页 / 目录 / 校对 / 设置 / 续读） | 已完成，iPhone 15 Pro 视口端到端测试通过 |
| Gitee 远端同步 | 已完成；兼容现有 `gitee.com/xgnmddxs/dsh` 仓库与 DSH 插件的书库格式，已对真实仓库只读拉取验证 |
| 原生能力 | HTTPS 请求桥（规避 CORS）、令牌存 Keychain、导出走系统分享面板，均由 iOS 壳提供 |
| 可直接安装的 `.ipa` | **待编译**：已选择 GitHub Actions 方案，需要你提供一个空的私有 GitHub 仓库 + 临时细粒度令牌（见下文） |
| PWA / 局域网预览 | 仅保留作开发预览，不再作为交付形态；原生 App 不依赖它 |

> 我没有创建或上传任何 GitHub 仓库；收到你的仓库地址和临时令牌后才会推送并触发 macOS 构建。你现在的 DSH 插件安装保持原样。

## 功能

- **离线书架**：导入 `.txt`（多选 / 桌面拖放）、搜索、继续阅读、从头阅读、删除确认；每本上限 64 MB；同名加 `(2)`。
- **编码**：UTF-8（含 BOM）、UTF-16 LE/BE、GB18030、Big5（与原插件一致）。
- **阅读**：沿用侧栏模式的 CSS 多栏分页；章节首尾翻页自动跨章；正文不滚动。
- **翻页**：左右滑动或轻点两侧；桌面端 ← →、PageUp/PageDown、空格。
- **目录**：底部弹层，每页 10 条，无滚动条，左右按钮翻组，自动定位到当前章。
- **设置**：字号 14–30 px（默认 19）、行距四档、宋体/系统字体、纸色/白色/夜间主题、宽屏排版（最大宽度 680 → 1040 px）。
- **校对当前页**：直接改当前页正文，保存后按原标题重新分章并回到原段落。
- **进度自动保存**：翻页、切章、切书、切后台都会保存章节 + 段落 + 百分比；重开自动续读。
- **导出 TXT**：App 内调用 iOS 系统分享面板（可“存储到文件”）；浏览器预览时退化为下载。
- **Gitee 同步**：手动「下载更新 / 上传更新」，同步 TXT 书库（含校对）、新增/删除、以及每台设备各自的阅读进度文件；冲突停止提示、不覆盖。
- **隐私**：所有数据只保存在本机；令牌存 iOS Keychain、不参与同步；除你主动触发的 Gitee 同步外没有任何联网请求。

### 与桌面插件的同步兼容性

手机与电脑共用同一个 Gitee 仓库目录结构（与原插件 `%DSH_HOME%/novel-reader/library` 的 git 仓库一致）：

- 根目录：`*.txt` 书库（手机上传为 UTF-8 + LF 文本，插件可直接读取）；
- `.novel-reader/progress/<设备ID>.json`：每台设备只写自己的进度文件，下载时按每本书的 `updatedAt` 取最新，`currentBook` 取 `currentBookUpdatedAt` 最新；字段与原插件完全一致；
- 手机有自己的设备 ID，与插件设备互不覆盖；
- 首次使用 / 换设备必须先「下载更新」建立基线；上传前如果远端有新提交会提示先下载；本地校对过的书若远端也有新版本，会停止并提示冲突文件，不覆盖任何一边；
- 删除会传播（本地删 → 上传后远端删；远端删 → 下载后本地删），但遇到未同步修改时会停止；
- 原插件的进度百分比基于它自己解析的章节数，手机端解析逻辑与插件一致（同一套分章与段落规则），进度以章节 + 段落为准。

**在插件端同步的步骤**：电脑插件里点「同步 → 下载更新」即可看到手机上传的书与进度；电脑上传后，手机端点「下载更新」。两边都启用时会话互不影响。

### 和桌面插件的差异

- 未移植底部极简单行模式、全局快捷键、DSH 主题联动。
- 同步走 Gitee OpenAPI（原生 URLSession）而不是本机 `git`，因此无需电脑运行；分支、令牌在 App 内填写。
- 令牌由 Gitee 私人令牌提供（需要 `projects` 仓库读写权限）；未填令牌只能拉取公开仓库，不能上传。
- 手机暂不提供冲突自动合并界面：遇到冲突会明确列出文件名并停止，需要你手动保留一份（重命名/删除其中一边后重新同步）。

## 现在需要你做的（用于出 IPA）

1. 在 GitHub 新建一个**空的私有仓库**（例如 `xsl-reader-ios`），不需要勾选 README/.gitignore。
2. 创建一个**临时 fine-grained PAT**，只授权这个仓库，权限：`Contents: Read and write`、`Workflows: Read and write`、`Actions: Read and write`（`Metadata` 会自动只读），有效期选最短并记住到期时间。
3. 把仓库地址（`https://github.com/用户名/仓库名`）和这个临时令牌发给我。

我会用它们在仓库里推送本工程、触发 `Build unsigned IPA` 的 macOS 构建、取回未签名 IPA 并放回本机 `dist/`。完成后请立刻在 GitHub 注销该令牌。

### 自签安装（需要你本人操作，Apple ID 不用给我）

1. iPhone 15 Pro 用数据线连电脑并点「信任」；iPhone 设置 → 隐私与安全性 → **开发者模式** → 打开并重启（iOS 18 必需）。
2. 打开 `E:\Sideloadly\Sideloadly.exe`，选 `XslReader-unsigned.ipa`，填你的 Apple ID，Start；按提示完成验证码 / 专用密码。
3. 安装后到 iPhone 设置 → 通用 → VPN 与设备管理 → 信任你的开发者证书。
4. 免费 Apple ID：7 天有效期、最多 3 个自签 App，到期重新用 Sideloadly 签；付费开发者账号可 1 年。

### 备选：如果以后有 Mac

```bash
cd xsl-reader-ios/ios
bash build-ipa.sh            # 不签名，产物 build/XslReader-unsigned.ipa
TEAM_ID=你的TeamID bash build-ipa.sh   # 可选：自动开发签名归档
```
或 `xcodegen generate && open XslReader.xcodeproj`，选 Team 和唯一 Bundle Identifier（默认 `local.xslreader.mobile`）后直接真机 Run。工程要求 Xcode 16+ / iOS 18 SDK。

## 在 App 内配置 Gitee 同步

1. 在 Gitee → 设置 → 私人令牌 → 生成新令牌，勾选 **projects**（仓库读写），复制令牌。
2. 打开 App，书架右上角点击云朵图标（阅读中在 Aa →「同步（Gitee 仓库）」）。
3. 仓库地址已预填 `https://gitee.com/xgnmddxs/dsh.git`，分支 `main`；粘贴令牌 →「保存设置」。
4. 点「下载更新」建基线（首次约 18 秒，下载两本约 15 MB 的书）；之后阅读、校对，再点「上传更新」。

令牌只保存在本机 Keychain（网页预览时为 localStorage），不会写进仓库或日志。

## 目录结构

```
xsl-reader-ios/
  mobile/                  独立阅读器（PWA 源文件，也是 iOS 壳打包的内容）
    index.html  styles.css  app.js  core.js  sync.js
    manifest.webmanifest  sw.js  icons/
  server/server.mjs        零依赖本地静态服务器（仅开发预览用）
  start-server.cmd         Windows 下双击启动本地预览
  ios/                     iOS 18+ 原生壳工程（最终交付形态）
    project.yml            XcodeGen 工程定义
    XslReader/XslReaderApp.swift  SwiftUI + WKWebView + HTTPS 桥 / Keychain / 系统分享导出
    XslReader/web/         mobile/ 的打包副本（build-ipa.sh 与 CI 会自动同步）
    XslReader/Assets.xcassets/AppIcon.appiconset/  1024 图标
    build-ipa.sh           macOS 一键归档出 IPA
  .github/workflows/build-ios-unsigned.yml  可选 CI（未推送）
  tests/
    core.test.mjs (9)  sync.test.mjs (9)  helpers.mjs
    ui-smoke.mjs  ui-sync.mjs
    gitee-live-read.mjs   对真实 Gitee 仓库的只读拉取验证（手动运行）
  screenshots/            阅读、设置、校对与同步面板截图（393×852）
  dist/                   交付 zip 包
```

## 测试

```bash
node --test tests/core.test.mjs tests/sync.test.mjs   # 18/18 通过
node server/server.mjs 8787                           # 另开终端（本地预览/界面测试用）
node tests/ui-smoke.mjs                               # 阅读器端到端，通过
node tests/ui-sync.mjs                                # 同步端到端（本地模拟 Gitee API），通过
node tests/gitee-live-read.mjs out.json               # 可选：真实仓库只读拉取（无需令牌）
```

界面测试需要本机 Chrome 与 `playwright-core`（`npm install --no-save playwright-core`）。
已覆盖：导入（UTF-8/GB18030）、分页/滑动/跨章、目录分组、设置、校对保存、续读、同步拉取与进度合并、校对后上传、设备进度文件格式、无变化推送、冲突保护（本地修改不被覆盖）、远端领先提示、错误令牌/仓库校验、首次同步基线。

## 已知限制

- 只支持 TXT；没有云同步 / Git 同步以外的同步后端（当前仅 Gitee）。
- 同步为手动操作，没有后台轮询；冲突只提示不自动合并。
- 手机端校对后导出/上传为 UTF-8（不再保留原文件 GB18030/Big5 编码）。
- PWA 在局域网 HTTP 下不能离线启动；它的同步受 Gitee CORS 限制，只能在 App 内使用（预览测试用本地模拟接口验证）。
- 真机 Safari/WKWebView 的最终验证需在 IPA 装到 iPhone 15 Pro 后进行（本机无 iPhone 连接）；IPA 二进制尚未生成。
