#!/usr/bin/env node

import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { WechatBridge } from "./bridge.js";
import { WeChatBot } from "@wechatbot/wechatbot";

async function main(): Promise<void> {
  const argv = await yargs(hideBin(process.argv))
    .scriptName("wechat-pi")
    .option("no-session", {
      type: "boolean",
      default: false,
      description: "Disable session persistence",
    })
    .option("session-dir", {
      type: "string",
      description: "Directory for session storage",
    })
    .option("work-dir", {
      type: "string",
      description: "Working directory for the agent",
    })
    .option("verbose", {
      alias: "v",
      type: "boolean",
      default: false,
      description: "Enable verbose logging",
    })
    .option("logout", {
      type: "boolean",
      default: false,
      description: "Clear WeChat credentials and exit",
    })
    .option("status", {
      type: "boolean",
      default: false,
      description: "Show bridge status and exit",
    })
    .strict()
    .help()
    .alias("h", "help")
    .parse();

  // Handle --logout flag
  if (argv.logout) {
    const bot = new WeChatBot({ storage: "file" });
    await bot.storage.delete("credentials").catch(() => {});
    console.log("微信凭证已清除");
    return;
  }

  const bot = new WeChatBot({
    storage: "file",
    logLevel: argv.verbose ? "debug" : "info",
  });

  const bridge = new WechatBridge(
    {
      noSession: argv["no-session"],
      sessionDir: argv["session-dir"],
      workDir: argv["work-dir"],
      verbose: argv.verbose,
    },
    bot,
  );

  // Handle --status flag
  if (argv.status) {
    console.log(bridge.getStatus());
    return;
  }

  // Login using QR code
  try {
    await bot.login();
  } catch (error) {
    console.error("微信登录失败，无法启动:", error);
    process.exit(1);
  }

  // Start the bridge (register message handlers)
  await bridge.start();

  // Start the bot's message polling loop
  await bot.start();

  // Setup signal handlers for graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n收到 ${signal} 信号，正在停止...`);
    await bridge.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // Keep the process running
  await new Promise(() => {});
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
