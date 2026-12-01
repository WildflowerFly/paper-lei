# PaperLei

面向 Windows 的本地 Markdown 工作台。当前是开发版，功能和验收进度见 [任务清单](docs/task-list.md)。不上传文档，不从 CDN 加载应用脚本。

## 本地构建

1. Windows x64、Microsoft Edge WebView2 Evergreen Runtime、Node.js 22.13+、pnpm 11.25.0（可用 `npm install -g pnpm@11.25.0`）。
2. 安装 rustup。推荐 Visual Studio Build Tools 的“使用 C++ 的桌面开发”和 Windows SDK，使用 `x86_64-pc-windows-msvc`；也可使用 x64 MinGW-w64，确保 `gcc`、`windres`、`dlltool` 在 PATH，并让 rustup 使用 `x86_64-pc-windows-gnu` 主机。仓库固定 Rust、前端及 Cargo 依赖版本。
3. 在仓库根目录执行：

   ```powershell
   pnpm install --frozen-lockfile
   cargo fetch --locked --manifest-path src-tauri/Cargo.toml
   pnpm desktop:dev
   ```

   `pnpm dev` 只启动浏览器前端；`pnpm desktop:dev` 启动 Vite 和原生窗口。开发服务器仅监听 `127.0.0.1:1420`，端口占用时请先关闭已有开发实例。

4. 运行 `pnpm desktop:build` 构建 release，启动 `src-tauri/target/release/paper-lei.exe`。使用 GNU 工具链时须保留同目录的 `WebView2Loader.dll`。release 不需要 Vite 或网络；此命令不生成安装包。

## 桌面操作

- 从快捷方式或直接运行 `paper-lei.exe`，进入欢迎页，不恢复上次打开的标签。通过资源管理器用 PaperLei 打开 `.md` 或 `.markdown` 文件时，直接进入该文档。
- 安装包声明这两种文件类型。若系统尚未默认使用 PaperLei，右键文件选择「打开方式 → 选择其他应用」，选择 PaperLei 后点「始终」；免安装版也可在此选择 `paper-lei.exe`。
- 从资源管理器把一个或多个 `.md`、`.markdown` 文件拖入 PaperLei 窗口，鼠标旁会显示 Markdown 文件图标。松开即可打开，已打开的文档不会重复创建标签。
- **文件 → 打开文件夹**：选择目录后，在左侧浏览其中的 `.md`、`.markdown` 文件。子目录按需展开，使用工作区标题旁的刷新按钮可以重新读取目录。
- **保存（Ctrl+S）**：直接写入原 Markdown 文件，不创建临时文件、备份或事务目录。打开的文件被其他程序修改后，源码和预览自动采用磁盘版本，无需手动确认；被替换的未保存编辑可用撤销找回。
- **文件 → 导出 PDF**：直接打开系统保存对话框，仅支持 `.pdf`。导出包含未保存的编辑，不会修改原文档，也不会覆盖同名文件。
- 从标签页右侧的 `×` 关闭标签。

## 开发检查

首次运行 `pnpm exec playwright install chromium`。在已配置桌面工具链的终端运行 `pnpm check`，依次检查格式、ESLint、类型、Vitest、Rust fmt/clippy/test、生产前端构建与 Playwright。也可单独运行 `pnpm test`、`pnpm check:rust` 或 `pnpm test:e2e`。E2E 报告位于 `playwright-report/`，失败截图在 `test-results/`；浏览器通过不替代原生验收。

`tests/fixtures/` 只放合成小样例；`pnpm fixtures` 在 `.tmp/fixtures/` 生成正文、代码、图表/图片混合三类 UTF-8 文件（各 1 / 5 / 10 MiB）。完整重复块之后用 ASCII 空格补齐，不截断多字节字符。样例不读取工作空间外的文档。

## 代码结构

```text
src/
├─ App.vue、main.ts       应用入口与功能装配
├─ features/
│  ├─ editor/            CodeMirror、编辑命令与搜索
│  ├─ preview/           Markdown 渲染、Worker、图表与滚动同步
│  ├─ documents/         文件树、保存、统计与导出
│  └─ workbench/         标签页、工作台布局、菜单与设置
├─ platform/             Tauri 文件 IPC 与宿主样式适配
├─ components/ui/        可跨功能复用的基础控件
└─ assets/、styles/      静态资产与全局样式
public/                  生产环境使用的隔离图表页面
src-tauri/
├─ src/                  窗口入口、IPC 命令、文件变更通知和原生导出
│  └─ documents/         原生文件授权和文档读写
└─ examples/、tests/      原生诊断探针与测试
tests/
├─ e2e/、unit/            浏览器回归和仓库工具测试
└─ fixtures/、probes/     测试样例与独立探针页面
docs/
├─ branding/             品牌图标原稿
└─ verification/         已归档的验收记录与截图
```

前端功能的单测和 Worker 随对应实现放置。原生权限配置仍在 `src-tauri/capabilities/` 和 `src-tauri/permissions/`，主窗口不具有任意文件读写权限。[产品需求](docs/prd.md)、[交互设计](docs/ui-ux-design.md)和[技术方案](docs/tdd.md)位于 `docs/`。

品牌图标原稿位于 [`docs/branding/paperlei-logo-source.png`](docs/branding/paperlei-logo-source.png)，网页和桌面图标分别保存在 `src/assets/` 与 `src-tauri/icons/`。

`pnpm build` 仅生成应用所需文件；需要运行原生渲染验收探针时，执行 `pnpm build:probes` 将探针单独构建到 `.tmp/probes/`，参见 [FND-05](docs/verification/FND-05.md)。`dist/`、`.tmp/`、`playwright-report/`、`test-results/` 及 `src-tauri/target/` 的生成产物不应提交；删除前请关闭使用这些产物的进程。
