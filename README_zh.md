# Pi WeChat Agent Bridge

一个将微信消息与 [Pi AI 编码代理](https://github.com/mariozechner/pi-coding-agent) 桥接的 TypeScript 工具，让你可以通过微信与 AI 编码助手进行自然语言交互。

[English Version](./README.md)

## 这是什么？

WeChat Pi Bridge 允许你直接在微信中与 Pi 的 AI 编码代理交互。这意味着你可以：

- 向 Pi 代理发送编码指令和问题
- 远程执行 Shell 命令
- 管理代理会话（新建会话、切换模型、压缩历史）
- 通过熟悉的微信对话完成所有操作

## 快速开始

### 安装

```bash
# 全局安装以使用命令行
npm install -g wechat-pi

# 或者直接使用 npx 运行
npx wechat-pi
```

### 运行桥接

```bash
# 使用默认设置启动桥接
wechat-pi

# 或开发模式（直接从源码运行）
pnpm dev
```

### 认证

1. 启动桥接 - 终端会显示二维码
2. 打开微信扫描二维码
3. 认证成功后即可发送消息

## 使用方法

### 发送消息

认证后，只需发送消息即可与 Pi 代理交互：

#### 普通文本消息
询问问题或发送编码指令：
- "如何用 Python 读取文件？"
- "创建一个排序数组的函数"
- "这段代码是做什么的？[粘贴代码]"

#### Shell 命令
执行终端命令（以 `!` 开头）：
```
!ls -la
!git status
!npm test
```

### 特殊命令

这些命令用于控制桥接行为：

| 命令 | 说明 |
|------|------|
| `/new` | 开始新的对话会话 |
| `/model [名称]` | 列出可用模型或切换到指定模型 |
| `/compact` | 压缩对话历史以减少 token 使用 |
| `/session` | 显示会话信息（文件、ID、消息数、token、模型） |
| `/name [名称]` | 设置或显示会话名称 |

### 命令行选项

```bash
wechat-pi [选项]

选项:
  --no-session     禁用会话持久化（仅内存模式）
  --session-dir   自定义会话存储目录
  --work-dir      代理的工作目录（默认：当前目录）
  --verbose       启用详细日志
  --logout        清除微信凭证并退出
  --status        显示桥接状态并退出
  --help          显示帮助信息
```

## 开发

### 前置要求

- Node.js >= 16
- pnpm（推荐）或 npm

### 设置

```bash
# 安装依赖
pnpm install

# 开发模式运行
pnpm dev

# 运行测试
pnpm test

# 构建生产版本
pnpm build

# 运行代码检查
pnpm lint
```

### 项目结构

```
wechat-pi/
├── src/
│   ├── bridge.ts    # 桥接核心逻辑
│   ├── cli.ts       # 命令行接口
│   └── types.ts     # TypeScript 类型定义
├── dist/            # 编译后的 JavaScript
├── test/            # 测试文件
└── package.json    # 包配置
```

## 工作原理

桥接充当微信消息和 Pi 代理之间的中介：

```
[微信] <──> [微信机器人] <──> [桥接] <──> [Pi 代理会话] <──> [AI 模型]
```

1. **接收消息**：微信机器人接收来自认证用户的消息
2. **命令处理**：特殊命令（`/new`、`/model`、`!cmd`）直接处理
3. **代理交互**：普通消息发送到 Pi 代理会话
4. **回复发送**：助手的回复通过微信发回

## 许可证

MIT ©