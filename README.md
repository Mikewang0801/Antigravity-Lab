# Antigravity-Lab (WSL2 & Multi-Model Orchestration)

面向 Windows + WSL2 混合开发环境的 Antigravity 增强副本。依托 Antigravity 原生 **Orchestrator 编排器机制**，实现**「Gemini 4 Neon 规划决策 + ChatGPT 订阅 / Codex / 第三方高性价比模型高效执行」**的多模型混合智能协同，兼顾顶级推理能力与模型开销优化。

<p align="center">
  <img src="assets/models-menu.png" alt="Antigravity Lab 多模型菜单" width="420" />
</p>

---

## 核心设计理念

### 1. 编排器协同架构（Orchestrator Hybrid Mode）
Antigravity 拥有出色的 Agent 编排机制（Orchestrator），但在原版中受限于官方单一生态。本项目从底层打通了多模型混合调度的能力：
- **决策者（Planner - 战略规划）**：推荐使用官方 **Gemini 4 Neon High**。凭借其百万级超长上下文窗口与全局推理能力，专注负责复杂任务拆解、系统架构设计与决策制定；
- **执行者（Worker / Executor - 代码落地）**：由 **ChatGPT 订阅模型（GPT-5.6 / GPT-6 / Codex）** 或第三方模型担任，专注于执行具体的函数编写、Debug、重构和工具调用；
- **成本与额度分流（Cost Optimization）**：对于日常语法检查、简单脚本修改、文档生成等轻量任务，无缝分流到接入的第三方高性价比模型（如 **DeepSeek-V4、GLM-5.3-Flash、Kimi-K3、MiniMax** 等），显著降低核心模型额度消耗，告别昂贵账单。

### 2. 深度适配 WSL2 混合开发环境（Windows 宿主 + Linux 后端）
上游项目仅支持 Windows 本地目录，不支持 WSL2 工作区。本项目补齐了 WSL2 开发者全套核心能力：
- **跨系统代理隧道桥（`lab/wsl-cloud-bridge.cjs`）**：
  在启动 WSL2 后端时，自动建立轻量级 TCP-over-stdio 隧道，将 Linux 侧 `language_server` 的 `--cloud_code_endpoint` 转发至 Windows 侧模型代理。无论 WSL2 使用 NAT 还是 Mirrored（镜像）网络模式均能即插即用，无需配置复杂的端口转发或修改 Windows 防火墙。
- **Linux Language Server 动态角色补丁**：
  自动解包并修补 Linux 端 `language_server` 内置的 `ROLE_FILTER` 模型校验，使第三方模型与 ChatGPT 订阅模型可以同时在 WSL2 的主模型选择器与 Orchestrator 规划/执行角色中自由分配。
- **原生支持在 WSL2 内直接构建**：
  直接在 WSL2 终端运行构建脚本，自动探测并映射 Windows 宿主机的 Antigravity 安装路径并输出成品。

### 3. 数据隔离与一键无损快照迁移
- **应用与数据隔离**：使用独立的 AppUserModelID（`com.local.agy-lab`）和独立数据目录（Linux/WSL 下为 `~/.gemini-agy-lab`，Windows 下为独立的 `%APPDATA%\AGY Lab`），不会覆盖原版配置与会话。
- **一键迁移历史记录**：提供专用迁移脚本 `scripts/sync_user_data.py`，支持将原版 Antigravity 的全部项目配置、安装插件以及 SQLite 历史会话数据库无损备份并同步至新目录。

---

## 快速上手

### 1. 本地构建 (WSL2 / Windows)

环境要求：Python 3.11+、Node.js 22.12+ 以及已安装的 Antigravity 2.35.x。

```bash
# 1. 安装构建依赖
npm install

# 2. 将对应版本的 Electron zip (如 electron-v44.9.1-win32-x64.zip) 与校验清单放进 build/source/

# 3. 在 WSL2 或 Windows 终端中运行构建（会自动识别宿主机安装目录）
python3 scripts/build_app.py
```
构建完成后产物位于 `dist/Antigravity Lab/`。

### 2. 一键同步原版项目与历史对话（可选）
如果您原本已经在 Antigravity 中配置了许多项目、插件和历史会话，只需在 WSL2 终端运行：
```bash
python3 scripts/sync_user_data.py
```
重启客户端即可无缝继承原版的全部会话与插件设置。

---

## 模型接入与配置

1. 启动 `Antigravity Lab.exe`，正常登录主账号后，在系统托盘右键打开 **AGY Lab → 第三方模型连接…**。
2. 配置您的模型来源：
   - **ChatGPT 订阅授权（实验性）**：点击 **Sign in with ChatGPT**，完成网页 OAuth 授权。成功后点击 **获取订阅模型** 即可获取 GPT-5.6 / GPT-6 / Codex 等订阅模型。
   - **OpenAI 兼容 API Key**：填入第三方中转或官方 API 端点（如 DeepSeek、OpenCode、智谱 GLM、月之暗面 Kimi 等）及 API Key，点击 **获取模型**。
3. 勾选需要使用的模型并点击 **添加所选模型**，然后**完全重启客户端**生效。
4. 在模型选择器中切换模型，或在 **Settings → Models → Orchestrator Settings** 中将 **Planner 设为 Gemini 4 Neon High**，**Worker 设为 GPT / 第三方模型**，体验强大的多模型编排！

---

## 自动化测试

项目内置了针对 WSL 桥接隧道与角色补丁的自动化测试用例：
```bash
# 运行 WSL 跨系统通信与补丁单元测试
node test/wsl-cloud-bridge.test.cjs

# 运行全套 Node / Python 测试套件
npm test
python3 -m unittest discover -s test -p "test_*.py"
```

---

## 鸣谢与声明

- 本项目基于 [Fanch-hui/agy-lab](https://github.com/Fanch-hui/agy-lab) 进行了深度扩展，增加了针对 WSL2 混合开发环境、跨系统通道、编排器调度优化与数据迁移方案。
- **免责声明**：本项目仅供技术探索与个人学习使用，不分发任何官方闭源二进制文件。修改客户端及使用第三方接口前，请遵守各服务商的服务条款与用户协议。
