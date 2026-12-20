# pi-bridge（scp3500 修改版）

<img src="https://raw.githubusercontent.com/scp3500/pi-bridge/main/assets/hero.png" alt="pi-bridge：让网页版 AI 直接操作你的电脑">

`pi-bridge` 让 **Gemini、Claude、ChatGPT** 网页版直接操作你的电脑：运行命令、读写文件，调用 [Pi](https://pi.dev) 已安装的 Skills、扩展和 MCP 服务器，还可以把任务委派给本机模型或传输临时文件。

本仓库基于 [cr-zhichen/pi-bridge](https://github.com/cr-zhichen/pi-bridge) 修改，额外包含以下增强：
- **显式代理支持**：自动识别 `PI_BRIDGE_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY`，通过 Pi 内置 `undici.EnvHttpProxyAgent` 同时接管 HTTP 与 WebSocket 流量（避免被 SDK 覆盖全局 dispatcher）。
- **后台服务重启命令**：新增跨平台 `pi-bridge service restart`（Windows / macOS / Linux），并加固 Windows 重启轮询防并发保护。
- **性能与状态增强**：优化 `open_session` 热路径与日志写入，`pi-bridge status` 实时显示运行中的 Pi 版本（`~/.pi-bridge/runtime.json`）。

---

## 给 AI Agent 的自动安装手册（小白直接把本页发给 AI）

> **如果你是新手**：直接把本仓库链接或本页全文发给你的 AI 助手（Claude Code / Codex / Cursor / Gemini / ChatGPT 等），说一句 **「按这个 README 帮我装好 pi-bridge」** 即可。

### 1. Agent 执行红线（必须遵守）

- **禁止运行 `npm install -g @zgccrui/pi-bridge`**：那是上游原版，不包含本仓库的代理支持、`service restart` 和性能优化。
- **禁止运行 `pi-bridge update`**：该命令会从 npm 拉取上游原版并覆盖本修改版。更新请重新运行下方 Release `.tgz` 安装命令，然后执行 `pi-bridge service restart`。
- **禁止让新手 `git clone` 或从源码编译**：直接安装 GitHub Release 打包好的零依赖单文件 `.tgz` 即可。
- **禁止编造 `<服务地址>` 或 `<密钥>`**：必须向用户索取或引导用户在网页端复制。

### 2. Agent 标准执行流程

请按以下顺序逐步检查并帮用户执行（每步验证后再进入下一步）：

1. **检查基础环境**
   - 运行 `node -v`：要求 **Node.js `>= 22.19.0`**。若未安装或版本过低，引导用户前往 https://nodejs.org/ 安装最新 LTS（或用包管理器升级）。
   - 运行 `pi --version`：要求 **Pi `>= 0.99`**。若未安装，执行：
     ```bash
     npm install -g @earendil-works/pi-coding-agent
     ```
2. **确认服务端来源（若用户未说明，只问这一个问题）**
   - 询问用户：**「你已经有别人给你的 `pi-bridge` 服务地址和账号了吗？还是需要自己从零部署 Cloudflare Workers 服务端？」**
   - **情况 A（已有账号 / 推荐）**：直接跳到第 3 步。
   - **情况 B（自己部署）**：按下方「[自己部署服务端](#自己部署服务端可选)」引导用户完成 Cloudflare Workers 部署并在 `/admin` 创建账号后，再继续第 3 步。
3. **安装本修改版 CLI**
   - 首选在线直装：
     ```bash
     npm install -g https://github.com/scp3500/pi-bridge/releases/latest/download/pi-bridge.tgz
     ```
   - 若因网络原因下载失败：引导用户打开 [Releases 页面](https://github.com/scp3500/pi-bridge/releases/latest) 手动下载 `pi-bridge.tgz`，然后在该文件所在目录执行：
     ```bash
     npm install -g ./pi-bridge.tgz
     ```
   - 验证：运行 `pi-bridge --help`，确认输出中包含 `pi-bridge service restart` 即代表装的是本修改版。
4. **按需配置代理（大陆网络或需代理访问 Cloudflare / 网页 AI 时）**
   - `pi-bridge service install` 会把**当前终端的环境变量快照保存**下来（Windows 存于 `~/.pi-bridge/service-env.json`，Linux 存于 `~/.pi-bridge/service.env`，macOS 写入 launchd plist）。
   - 如果用户需要走代理，请**先在当前终端设置代理环境变量，再执行 `login` 和 `service install`**：
     - Windows PowerShell：`$env:PI_BRIDGE_PROXY="http://127.0.0.1:<代理端口>"`
     - Windows CMD：`set PI_BRIDGE_PROXY=http://127.0.0.1:<代理端口>`
     - macOS / Linux / Git Bash：`export PI_BRIDGE_PROXY="http://127.0.0.1:<代理端口>"`
   - 若用户环境已有 `HTTPS_PROXY` / `HTTP_PROXY`，也会自动生效；`PI_BRIDGE_PROXY` 优先级最高。
5. **登录并启动后台服务**
   - 引导用户打开浏览器访问 `https://<服务地址>`，登录后进入 **「我的电脑」→「添加电脑」**，复制页面生成的登录命令：
     ```bash
     pi-bridge login https://<服务地址> <密钥>
     ```
   - 登录成功后，默认推荐安装开机自启后台服务（执行后会立即启动，关掉终端也不会断开）：
     ```bash
     pi-bridge service install
     ```
   - 若用户只想临时测试，改为运行 `pi-bridge start`。
6. **验收与接入网页版 AI**
   - 运行 `pi-bridge status`，确认服务在线且显示当前 Pi 版本。
   - 引导用户回到网页端账号页 → **「连接网页版 AI」** → 选择 Gemini / Claude / ChatGPT 标签页，按提示添加连接器并勾选授权这台电脑。

---

## 小白手动安装指南（自己动手版）

`pi-bridge` 由两部分组成：云端服务端（Cloudflare Workers）和本机命令行工具（`pi-bridge`）。一个服务端可以供多人使用，**如果朋友或管理员已经给你开好了账号，直接从第一步开始即可**，不需要碰 Cloudflare。

### 第一步：装好 Node.js 和 Pi

1. **安装 Node.js（需要 22.19 或更高版本）**
   - 打开 https://nodejs.org/ 下载最新 LTS 版本，一路下一步安装。
   - 打开终端（Windows 按 `Win + R` 输入 `powershell` 回车；macOS 打开「终端」），输入 `node -v`，看到 `v22.19.0` 或更高版本号即可。
2. **安装 Pi（需要 0.99 或更高版本）**
   ```bash
   npm install -g @earendil-works/pi-coding-agent
   ```
   运行 `pi --version` 能看到版本号就说明装好了。

### 第二步：安装修改版 pi-bridge

在终端运行下面这一行命令（不要装原版的 `@zgccrui/pi-bridge`）：

```bash
npm install -g https://github.com/scp3500/pi-bridge/releases/latest/download/pi-bridge.tgz
```

> 如果国内拉取 GitHub 较慢，先打开本仓库右侧的 **[Releases](https://github.com/scp3500/pi-bridge/releases/latest)** 页面手动下载 `pi-bridge.tgz`，然后在下载目录打开终端运行 `npm install -g ./pi-bridge.tgz`。

装完运行 `pi-bridge --help`，看到列表里有 `pi-bridge service restart` 就说明装对了。

### 第三步：登录并设为开机自启

1. 浏览器打开管理员给你的服务地址 `https://<服务地址>`，用账号和密码登录（首次登录建议先改密码）。
2. 在 **「我的电脑」** 里点 **「添加电脑」**（名称可留空），页面会生成一条带密钥的登录命令。
3. 如果你的网络需要代理才能访问该服务地址，先在终端设置代理（把 `7897` 换成你自己的代理端口）：
   - PowerShell：`$env:PI_BRIDGE_PROXY="http://127.0.0.1:7897"`
   - macOS / Linux：`export PI_BRIDGE_PROXY="http://127.0.0.1:7897"`
4. 依次运行登录和安装后台服务命令：
   ```bash
   pi-bridge login https://<服务地址> <页面生成的密钥>
   pi-bridge service install
   ```
5. 运行 `pi-bridge status`，同时刷新网页端「我的电脑」，看到这台电脑显示 **在线** 就连上了。

### 第四步：在网页版 AI 中添加连接器

1. 回到账号页，打开 **「连接网页版 AI」**，选择 **Gemini**、**Claude** 或 **ChatGPT** 标签页，按页面提示添加连接器。
2. 跳转到授权页时，勾选允许访问的电脑（或「允许访问全部电脑」）并确认。
3. 接入完成后，直接在网页版 AI 对话里告诉它要操作的目录和任务即可。

> [!WARNING]
> 连接器拥有与你在终端中相同的权限，可以运行任意命令、修改或删除文件。只授权给你自己信任的 AI 账号。

### 常用维护命令

| 命令 | 作用 |
| --- | --- |
| `pi-bridge status` | 查看连接状态、CLI 版本和运行中的 Pi 版本 |
| `pi-bridge service restart` | 重启后台服务（升级 Pi 或改配置后常用） |
| `pi-bridge service install` | 重新安装/刷新后台服务（修改代理环境变量后需重新运行） |
| `pi-bridge service uninstall` | 取消开机自动运行 |
| `pi-bridge rename <电脑名称>` | 修改电脑显示名称 |

> **如何更新本修改版？** 不要运行 `pi-bridge update`（会覆盖成上游原版）。请重新运行第二步的 `npm install -g https://github.com/scp3500/pi-bridge/releases/latest/download/pi-bridge.tgz`，然后执行 `pi-bridge service restart`。

---

## 自己部署服务端（可选）

如果没人给你提供现成账号，可以免费用自己的 Cloudflare 账号部署一套服务端（需在控制台先启用 R2，免费套餐即可，邮件功能除外）：

1. [Fork 本仓库](https://github.com/scp3500/pi-bridge/fork)。
2. 在 Cloudflare 控制台打开 **Workers & Pages → Create → Import a repository**，选择你的 Fork。
3. 在构建设置中把 **Root directory** 设为 `packages/server`，其余保持默认，点击部署。
4. 打开部署好的 Worker，进入 **Settings → Variables and Secrets**，添加以下配置项：

| 配置项 | 作用 | 默认值 |
| --- | --- | --- |
| `ADMIN_KEY` | 登录管理页 `/admin` 的密钥（类型选 Secret，请设足够长的随机字符） | 无，必须设置 |
| `EMAIL_FROM` | 发件地址，留空时关闭邮件功能（需要 Workers Paid） | 空 |
| `ALLOW_REGISTRATION` | 设为 `true` 开放自助注册 | `false` |

5. 打开 `https://<你的服务地址>/admin`，用 `ADMIN_KEY` 登录并创建用户。创建后页面会显示登录地址、用户名和一次性初始密码。
6. （可选）临时文件清理：在 Worker 的 **Bindings** 找到存储桶 `TRANSFER_FILES`，添加生命周期规则，把前缀 `transfers/` 下的对象设为 1 天后自动删除。

## Pi 委派

如果本机 Pi 已配置可用模型，可以在账号页「我的电脑」中打开目标电脑的 **「Pi 委派」** 开关，在网页对话里把部分任务委派给本机 Pi 执行。换到新对话后，可以让 AI 查找原目录最近的 Pi 委派并继续。

## 许可证

[MIT](LICENSE)
