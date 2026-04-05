# Pi WeChat RPC

Pi Network的微信集成远程过程调用(RPC)交互TypeScript库。

## 特性

- 🔐 Pi Network安全认证
- 💬 微信集成和消息处理
- 🛠️ 类型安全的RPC客户端实现
- 🧪 全面的测试覆盖
- 📦 现代化TypeScript构建系统

## 安装

```bash
npm install pi-wechat-rpc
```

## 快速开始

```typescript
import { PiWeChatClient } from 'pi-wechat-rpc';

const client = new PiWeChatClient({
  appId: 'your-app-id',
  secret: 'your-secret'
});

await client.login();
const messages = await client.getMessages();
console.log(messages);
```

## 配置

客户端可以通过各种选项进行配置：

```typescript
const config = {
  appId: 'your-app-id',
  secret: 'your-secret',
  timeout: 30000,
  retryAttempts: 3
};
```

## API参考

### 客户端方法

- `login()` - 与Pi Network认证
- `getMessages()` - 检索微信消息
- `sendMessage(to, message)` - 发送消息
- `logout()` - 断开与服务器的连接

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