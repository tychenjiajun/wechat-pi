# Pi WeChat Agent Bridge

一个将微信消息与Pi Network AI编码代理桥接的TypeScript工具，通过WeChat实现与Pi的自然语言交互。

## 特性

- 🔐 通过二维码进行安全的WeChat认证
- 💬 通过WeChat消息进行自然语言交互
- 🤖 与Pi Network AI编码代理集成
- 🧪 全面的测试覆盖
- 📦 现代化的TypeScript构建系统

## 安装

```bash
npm install pi-wechat-rpc
```

## 快速开始

该项目提供了一个命令行界面，用于通过WeChat与Pi Network的AI编码代理进行交互。

### 安装

```bash
npm install -g wechat-pi
```

### 使用方法

1. **启动桥接**:
   ```bash
   wechat-pi
   ```

2. **使用WeChat扫描二维码**进行认证

3. **直接在WeChat中发送消息**：
   - 普通文本：询问问题或给出编码指令
   - Shell命令：`!ls` - 执行终端命令
   - 新会话：`/new` - 开始新的对话
   - 更改模型：`/model claude` - 切换AI模型
   - 压缩会话：`/compact` - 减少token使用

## 命令行选项

```bash
wechat-pi [options]

选项:
  --no-session    禁用会话持久化
  --session-dir   会话存储目录
  --work-dir      代理的工作目录
  --verbose       启用详细日志记录
  --logout        清除WeChat凭据并退出
  --status        显示桥接状态并退出
```

## 消息命令

### 特殊命令

- `!command` - 执行shell命令
- `/new` - 开始新的对话会话
- `/model [name]` - 列出或切换AI模型
- `/compact [args]` - 压缩对话历史

### 普通消息

发送任何文本消息与Pi AI代理交互。代理将处理您的请求并通过WeChat发送响应。

## 开发

### 前提条件

- Node.js >= 16
- pnpm包管理器

### 设置

```bash
pnpm install
```

### 运行测试

```bash
pnpm test
```

### 构建

```bash
pnpm build
```

## 许可证

MIT © 陈佳俊