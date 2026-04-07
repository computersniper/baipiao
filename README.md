# 白嫖 (baipiao)

> ⚠️ **声明**：本项目仅供学习与研究使用，旨在探索浏览器自动化技术。请遵守 DeepSeek 相关服务条款。

这是一个基于 Node.js 与浏览器自动化技术（原生 Chrome DevTools Protocol）的本地服务。它能够接管你本地已经登录的 DeepSeek 网页版（[chat.deepseek.com](https://chat.deepseek.com)），并将其包装成一个标准的、兼容 OpenAI 格式的本地 HTTP API。

这意味着，你可以使用任何支持自定义 API 代理的 AI 客户端（例如 Claude Code CLI、Chatbox 等），无缝接入网页版 DeepSeek，实现本地免费调用（“白嫖”）。

## 🌟 核心特性

- **绕过限制**：通过底层 CDP（`chrome-remote-interface`）协议模拟真实用户按键与点击，有效绕过了基于 DOM 选择器和剪贴板可能带来的反爬/封控问题。
- **中文无乱码**：放弃了容易产生编码问题的 DOM 赋值方案，采用原生的 `char` 键盘事件逐字输入，完美解决“锟斤拷”乱码问题。
- **兼容 OpenAI 格式**：提供了标准的 `/v1/chat/completions` 接口，零成本接入市面上绝大多数 AI 工具。
- **极简架构**：基于 Bun/Node.js + Hono 构建，轻量且高性能。

## 🚀 快速开始

### 1. 准备工作

你必须先在本地启动一个**开启了远程调试端口**的 Chrome 浏览器实例，并在这个浏览器中登录好 DeepSeek 网页版。

由于 Windows 的限制，你必须先**完全退出**所有正在运行的 Chrome 进程。

**Windows 启动命令示例：**
```bash
# 彻底杀掉所有 Chrome 进程
taskkill /F /IM chrome.exe /T

# 开启调试端口并指定一个新的用户数据目录（避免与你的日常 Chrome 冲突）
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="C:\ChromeDebug"
```

浏览器启动后，请手动访问 `https://chat.deepseek.com/` 并完成登录操作。

### 2. 安装与运行服务

确保你的环境中已安装了 [Bun](https://bun.sh/)（或使用 Node.js + npm）。

```bash
# 进入项目目录
cd baipiao

# 安装依赖
bun install

# 复制环境变量配置
cp .env.example .env

# 启动服务 (默认运行在 http://localhost:3000)
bun run dev
```

### 3. API 调用测试

你可以直接使用 `curl` 或者 Postman 来测试 API。

**标准对话接口:**
```bash
curl -X POST http://localhost:3000/v1/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"你好，介绍一下你自己"}'
```

**OpenAI 兼容接口:**
```bash
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek-web",
    "messages": [{"role": "user", "content": "写一首关于赛博朋克的七言绝句"}]
  }'
```

**Anthropic 兼容接口 (模型名称包含 claude):**
```bash
curl -X POST http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-3-5-sonnet-20241022",
    "messages": [{"role": "user", "content": "写一首关于赛博朋克的七言绝句"}]
  }'
```

> **⚠️ 注意 (Windows 用户测试乱码问题):** 
> 
> 当您在 **Windows CMD 或 PowerShell** 下直接使用 `curl` 包含中文进行测试时，由于默认终端代码页通常不是 UTF-8，可能会导致发送给服务端的 JSON 发生**中文乱码**，从而导致 DeepSeek 收到乱码而返回不相关的回答。
> 
> **解决方案：**
> 1. 在 CMD 中测试前，先执行 `chcp 65001` 切换到 UTF-8 编码。
> 2. 建议使用 Git Bash、WSL 等原生支持 UTF-8 的终端进行测试。
> 3. 或者直接在支持配置 API 的客户端（如 Chatbox, Claude Code 等）中使用，客户端调用**不会**有任何乱码问题。

## 🛠 环境变量配置 (`.env`)

你可以通过修改 `.env` 文件来调整服务行为：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `CHROME_DEBUG_PORT` | `9222` | Chrome 远程调试的端口号 |
| `SERVER_PORT` | `3000` | 本地 HTTP 服务的监听端口 |
| `DEEPSEEK_URL` | `https://chat.deepseek.com/` | DeepSeek 聊天界面的 URL |
| `MAX_MESSAGES_PER_CHAT` | `10` | (预留) 单个对话的上下文上限 |

## 📚 技术细节与踩坑记录

本项目在演进过程中经历了几次核心重构：
1. **Puppeteer 弃用**：早期尝试使用 Puppeteer 控制，但由于 DeepSeek 网页端的安全策略，导致 `selector.startsWith is not a function` 报错频发。最终改用更底层的原生 CDP (`chrome-remote-interface`)。
2. **输入方式演进**：放弃了剪贴板和 DOM `value` 赋值，因为会引发严重的中文乱码。目前采用的是模拟真实键盘按键 (`dispatchKeyEvent` type: `char`)。
3. **发送按钮定位**：不依赖固定的 Class Name（因为经常变动），而是通过查找页面上未被禁用的、包含 SVG 且有一定宽度的 `button` 元素来计算坐标并模拟鼠标点击。

## 📝 License

MIT
