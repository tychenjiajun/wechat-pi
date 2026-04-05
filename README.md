# Pi WeChat RPC

A TypeScript library for interacting with Pi Network's WeChat integration through Remote Procedure Call (RPC) functionality.

## Features

- 🔐 Secure authentication with Pi Network
- 💬 WeChat integration and messaging
- 🛠️ Type-safe RPC client implementation
- 🧪 Comprehensive test coverage
- 📦 Modern TypeScript build system

## Installation

```bash
npm install pi-wechat-rpc
```

## Quick Start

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

## Configuration

The client can be configured with various options:

```typescript
const config = {
  appId: 'your-app-id',
  secret: 'your-secret',
  timeout: 30000,
  retryAttempts: 3
};
```

## API Reference

### Client Methods

- `login()` - Authenticate with Pi Network
- `getMessages()` - Retrieve WeChat messages
- `sendMessage(to, message)` - Send a message
- `logout()` - Disconnect from the service

## Development

### Prerequisites

- Node.js >= 16
- pnpm package manager

### Setup

```bash
pnpm install
```

### Running Tests

```bash
pnpm test
```

### Building

```bash
pnpm build
```

## License

MIT © Jiajun Chen