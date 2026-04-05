#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { WechatBridge } from './bridge.js';
import { loadClientFromDisk, login, logout } from './login.js';

async function main(): Promise<void> {
  const argv = await yargs(hideBin(process.argv))
    .scriptName('wechat-pi')
    .option('no-session', {
      type: 'boolean',
      default: false,
      description: 'Disable session persistence',
    })
    .option('session-dir', {
      type: 'string',
      description: 'Directory for session storage',
    })
    .option('work-dir', {
      type: 'string',
      description: 'Working directory for the agent',
    })
    .option('verbose', {
      alias: 'v',
      type: 'boolean',
      default: false,
      description: 'Enable verbose logging',
    })
    .option('logout', {
      type: 'boolean',
      default: false,
      description: 'Clear WeChat credentials and exit',
    })
    .option('status', {
      type: 'boolean',
      default: false,
      description: 'Show bridge status and exit',
    })
    .strict()
    .help()
    .alias('h', 'help')
    .parse();

  // Handle --logout flag
  if (argv.logout) {
    await logout();
    return;
  }

  // Try to load credentials, or prompt login
  const auth = loadClientFromDisk() ?? (await login());

  if (!auth) {
    console.error('微信登录失败，无法启动');
    process.exit(1);
  }

  const bridge = new WechatBridge(
    {
      noSession: argv['no-session'],
      sessionDir: argv['session-dir'],
      workDir: argv['work-dir'],
      verbose: argv.verbose,
    },
    auth,
  );

  // Handle --status flag
  if (argv.status) {
    console.log(bridge.getStatus());
    return;
  }

  // Start the bridge
  await bridge.start();

  // Setup signal handlers for graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n收到 ${signal} 信号，正在停止...`);
    await bridge.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Keep the process running
  await new Promise(() => {});
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
