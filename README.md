# Pi WeChat Agent Bridge

A TypeScript tool that bridges WeChat messaging with Pi Network's AI coding agent, enabling natural language interaction with Pi through WeChat.

## Features

- 🔐 Secure WeChat authentication via QR code
- 💬 Natural language interaction through WeChat messages
- 🤖 Integration with Pi Network's AI coding agent
- 🧪 Comprehensive test coverage for message handling
- 📦 Modern TypeScript build system with rolldown

## Installation

```bash
npm install -g wechat-pi
```

## Quick Start

This project provides a command-line interface to interact with Pi Network's AI coding agent through WeChat.

### Installation

```bash
npm install -g wechat-pi
```

### Usage

1. **Start the bridge**:
   ```bash
   wechat-pi
   ```

2. **Scan the QR code** with your WeChat app to authenticate

3. **Send messages** directly in WeChat:
   - Regular text: Ask questions or give coding instructions
   - Shell commands: `!ls` - Execute terminal commands
   - New session: `/new` - Start a fresh conversation
   - Change model: `/model claude` - Switch AI models
   - Compact session: `/compact` - Reduce token usage

## Command Line Options

```bash
wechat-pi [options]

Options:
  --no-session    Disable session persistence
  --session-dir   Directory for session storage
  --work-dir      Working directory for the agent
  --verbose       Enable verbose logging
  --logout        Clear WeChat credentials and exit
  --status        Show bridge status and exit
```

## Message Commands

### Special Commands

- `!command` - Execute shell commands
- `/new` - Start a new conversation session
- `/model [name]` - List or switch AI models
- `/compact [args]` - Compact the conversation history

### Regular Messages

Send any text message to interact with the Pi AI agent. The agent will process your request and send responses back through WeChat.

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