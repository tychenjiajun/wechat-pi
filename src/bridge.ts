import type { WeChatBot, IncomingMessage } from "@wechatbot/wechatbot";
import type { AssistantMessage, TextContent } from "@mariozechner/pi-ai";
import type { AgentSessionEvent } from "@mariozechner/pi-coding-agent";
import {
  type AgentSession,
  createAgentSession,
  SessionManager,
  SettingsManager,
  getAgentDir,
} from "@mariozechner/pi-coding-agent";

type NotificationLevel = "info" | "warning" | "error";

export interface BridgeOptions {
  noSession?: boolean;
  sessionDir?: string;
  workDir?: string;
  verbose?: boolean;
}

type PendingMessage = {
  msg: IncomingMessage;
  timeoutId: ReturnType<typeof setTimeout>;
  // Track how many assistant messages we've replied for this pending user message
  repliedCount: number;
};

export class WechatBridge {
  private session: AgentSession | null = null;
  private pendingMessages: PendingMessage[] = [];
  // The current pending message being processed (set when user message_end fires)
  private currentPending: PendingMessage | null = null;

  /** Process message_end events for faster replies */
  private async onMessageEnd(event: AgentSessionEvent): Promise<void> {
    if (event.type !== "message_end") return;

    const message = event.message;

    this.log(`收到消息：${message.role}`, "info");

    if (message.role === "user") {
      // Find the matching pending message and set as current
      const contentArray = Array.isArray(message.content) ? message.content : [message.content];
      const userText = contentArray
        .filter((c): c is TextContent => typeof c === "object" && c !== null && c.type === "text")
        .map((c) => c.text)
        .join("\n");

      this.log(`收到用户消息：${userText}`, "info");
      // Capture previous pending before checking/assigning new one
      const previousPending = this.currentPending;

      if (previousPending && previousPending.msg.text !== userText) {
        // Clear timeout for previous pending
        clearTimeout(previousPending.timeoutId);

        // If no assistant messages were replied for previous pending, send fallback
        if (previousPending.repliedCount === 0) {
          this.log(`Pi 没有产出可发送的文本回复。${previousPending.msg.text}`, "warning");
          await this.bot
            .reply(previousPending.msg, `Pi 没有产出可发送的文本回复。${previousPending.msg.text}`)
            .catch(() => {});
        }

        const pendingIdx = this.pendingMessages.findIndex((p) => p === previousPending);
        if (pendingIdx !== -1) {
          this.pendingMessages.splice(pendingIdx, 1);
        }
      }

      const pendingResult = this.pendingMessages.find((pending) => pending.msg.text === userText);
      if (pendingResult) {
        // Preserve repliedCount from previous pending if no match
        if (!this.currentPending || this.currentPending.msg.text !== userText) {
          const previousRepliedCount = this.currentPending?.repliedCount ?? 0;
          this.currentPending = pendingResult;
          // Carry forward repliedCount if this pending was not yet assigned
          if (this.currentPending.repliedCount === 0) {
            this.currentPending.repliedCount = previousRepliedCount;
          }
        }
        this.log(`开始处理用户消息：${userText}`, "info");
      }
    } else if (message.role === "assistant") {
      const currentPendingMsg = this.currentPending?.msg.text ?? "null";
      this.log(`[DEBUG] assistant 收到，currentPending.msg.text="${currentPendingMsg}"`, "info");

      const assistantMsg = message;
      const textBlocks = assistantMsg.content.filter((c): c is TextContent => c.type === "text");
      const reply = textBlocks.map((c) => c.text).join("\n\n");

      this.log(`收到助手消息：${reply}`, "info");
      this.log(
        `[DEBUG] content.length=${assistantMsg.content.length}, textBlocks.length=${textBlocks.length}`,
        "info",
      );

      // Reply to the current pending message
      if (!this.currentPending) {
        this.log("[DEBUG] 没有 currentPending，跳过助手消息", "warning");
        return;
      }

      if (reply.trim()) {
        await this.bot.sendTyping(this.currentPending.msg.userId).catch(() => {});
        await this.bot.reply(this.currentPending.msg, reply).catch(() => {});
        this.currentPending.repliedCount++;
        this.log(`已回复助手消息（第 ${this.currentPending.repliedCount} 条）`, "info");
      } else if (assistantMsg.content.length > 0) {
        // Assistant produced non-text content (thinking, tool calls, etc.)
        // Mark as replied so we don't send fallback
        this.currentPending.repliedCount++;
        this.log(
          `助手产出非文本内容（${assistantMsg.content.map((c) => c.type).join(", ")}）`,
          "info",
        );
      } else {
        this.log("[DEBUG] 助手消息内容为空！repliedCount 不增加", "warning");
      }
    }
  }

  constructor(
    private readonly options: BridgeOptions,
    private readonly bot: WeChatBot,
  ) {}

  private log(message: string, level: NotificationLevel = "info"): void {
    const printer = level === "error" ? console.error : console.log;
    printer(`[wechat/${level}] ${message}`);
  }

  get verbose(): boolean {
    return !!this.options.verbose;
  }

  async createSession(): Promise<AgentSession> {
    const cwd = this.options.workDir ?? process.cwd();
    const agentDir = getAgentDir();

    const sessionManager = this.options.noSession
      ? SessionManager.inMemory(cwd)
      : this.options.sessionDir
        ? SessionManager.create(cwd, this.options.sessionDir)
        : SessionManager.create(cwd);

    const settingsManager = SettingsManager.create(cwd, agentDir);

    const { session } = await createAgentSession({
      cwd,
      agentDir,
      sessionManager,
      settingsManager,
    });

    return session;
  }

  async start(): Promise<void> {
    try {
      this.session = await this.createSession();
      this.log("Pi AgentSession 已初始化", "info");
    } catch (error) {
      this.log(`Pi AgentSession 初始化失败：${this.formatError(error)}`, "error");
      this.session = null;
      return;
    }

    this.log("微信桥接已启动", "info");

    // Subscribe to message_end events for faster replies
    this.session?.subscribe((event: AgentSessionEvent) => {
      if (event.type === "message_end") {
        void this.onMessageEnd(event);
      }
    });

    // Register message handler using SDK's event system
    this.bot.onMessage(async (msg) => {
      await this.processMessage(msg);
    });
  }

  async stop(): Promise<void> {
    if (this.session) {
      await this.session.abort().catch(() => {});
      this.session.dispose();
      this.session = null;
    }

    // Clear timeouts and reply all pending messages as aborted
    for (const pending of this.pendingMessages) {
      clearTimeout(pending.timeoutId);
      if (pending.repliedCount === 0) {
        await this.bot.reply(pending.msg, `Aborted: ${pending.msg.text}`).catch(() => {});
      }
    }
    this.pendingMessages = [];
    this.currentPending = null;

    this.log("微信桥接已停止", "info");
  }

  getStatus(): string {
    const botStatus = this.bot.isRunning ? "running" : "stopped";
    const credentials = this.bot.getCredentials();
    const lines = [
      `凭证状态：${botStatus}`,
      `Bot 账号：${credentials?.accountId || "N/A"}`,
      `Bot 用户 ID: ${credentials?.userId || "N/A"}`,
      `Agent 会话：${this.session ? "active" : "inactive"}`,
    ];
    return lines.join("\n");
  }

  private async processMessage(msg: IncomingMessage): Promise<void> {
    const abortController = new AbortController();
    const { signal } = abortController;
    const trimmed = msg.text.trim();

    // Handle shell commands
    if (trimmed.startsWith("!")) {
      await this.handleShellCommand(msg, signal);
      return;
    }
    // Handle /new command
    if (trimmed === "/new") {
      await this.handleNewSessionCommand(msg);
      return;
    }
    // Handle /model command
    if (trimmed.startsWith("/model")) {
      await this.handleModelCommand(msg, signal);
      return;
    }
    // Handle /compact command
    if (trimmed.startsWith("/compact")) {
      await this.handleCompactCommand(msg, signal);
      return;
    }
    // Handle /session command
    if (trimmed === "/session") {
      await this.handleSessionInfoCommand(msg);
      return;
    }
    // Handle /name command
    if (trimmed.startsWith("/name")) {
      await this.handleNameCommand(msg);
      return;
    }

    // Create pending entry with timeout
    const pending: PendingMessage = {
      msg,
      timeoutId: setTimeout(
        async () => {
          const idx = this.pendingMessages.findIndex((p) => p === pending);
          if (idx !== -1) {
            this.pendingMessages.splice(idx, 1);
            // Only send timeout message if no replies were sent
            if (pending.repliedCount === 0) {
              await this.bot.reply(msg, "超时（超过 1 小时）").catch(() => {});
            }
          }
        },
        60 * 60 * 1000,
      ),
      repliedCount: 0,
    };

    // Add to pending queue BEFORE calling prompt to handle synchronous agent_end
    this.pendingMessages.push(pending);

    await this.bot.sendTyping(msg.userId).catch(() => {});
    this.log(`处理消息：${msg.text}`, "info");

    await this.session?.prompt(msg.text, {
      streamingBehavior: "followUp",
    });
  }

  private async handleNewSessionCommand(msg: IncomingMessage): Promise<void> {
    try {
      // Clear timeouts and reply all pending messages as aborted
      for (const pending of this.pendingMessages) {
        clearTimeout(pending.timeoutId);
        await this.bot.reply(pending.msg, `Aborted: ${pending.msg.text}`).catch(() => {});
      }
      this.pendingMessages = [];
      this.currentPending = null;

      await this.session?.abort().catch(() => {});
      this.session?.dispose();
      this.session = await this.createSession();
      this.log("已切换到新会话", "info");
      await this.bot.reply(msg, "已开始新会话").catch(() => {});
    } catch (error) {
      const errorMsg = `创建新会话失败：${this.formatError(error)}`;
      this.log(errorMsg, "error");
      await this.bot.reply(msg, errorMsg).catch(() => {});
    }
  }

  private async handleModelCommand(msg: IncomingMessage, signal?: AbortSignal): Promise<void> {
    const modelArgs = msg.text.trim().slice(6).trim();

    if (signal?.aborted) {
      throw new Error("Aborted");
    }

    if (!modelArgs) {
      const model = this.session?.model;
      await this.bot
        .reply(msg, `当前模型：${model ? `${model.provider}/${model.id}` : "未设置"}`)
        .catch(() => {});
      return;
    }

    const availableModels = await this.session?.modelRegistry.getAvailable();
    const [searchProvider, searchId] = modelArgs.toLowerCase().split(/[ /]/);
    this.log(
      `搜索模型：${modelArgs}, searchProvider: ${searchProvider}, searchId: ${searchId}`,
      "info",
    );

    const initialMatches =
      searchId && searchProvider
        ? (availableModels?.filter(
            (m) =>
              m.id.toLowerCase().includes(searchId) &&
              m.provider.toLowerCase().includes(searchProvider),
          ) ?? [])
        : searchProvider
          ? (availableModels?.filter((m) => m.provider.toLowerCase().includes(searchProvider)) ??
            [])
          : [];

    this.log(`matches: ${initialMatches.length}`, "info");

    const matches =
      initialMatches.length === 0
        ? searchId && searchProvider
          ? (availableModels?.filter(
              (m) =>
                m.id.toLowerCase().includes(searchId) ||
                m.provider.toLowerCase().includes(searchProvider),
            ) ?? [])
          : searchProvider
            ? (availableModels?.filter((m) => m.id.toLowerCase().includes(searchProvider)) ?? [])
            : []
        : initialMatches;

    if (matches.length === 0) {
      await this.bot.reply(msg, `未找到匹配的模型：\`${modelArgs}\``).catch(() => {});
    } else if (matches.length === 1 && matches[0]) {
      const matched = matches[0];
      try {
        await this.session?.setModel(matched);
        await this.bot.reply(msg, `模型已切换：${matched.provider}/${matched.id}`).catch(() => {});
      } catch {
        await this.bot.reply(msg, `设置模型失败`).catch(() => {});
      }
    } else {
      const modelList = matches
        .slice(0, 10)
        .map((m) => `- ${m.provider}/${m.id}`)
        .join("\n");
      const extraInfo = matches.length > 10 ? `\n\n还有 ${matches.length - 10} 个匹配...` : "";
      await this.bot
        .reply(msg, `找到 ${matches.length} 个匹配的模型:\n\n${modelList}${extraInfo}`)
        .catch(() => {});
    }
  }

  private async handleShellCommand(msg: IncomingMessage, signal?: AbortSignal): Promise<void> {
    const commandLine = msg.text.slice(1).trim();
    if (!commandLine) {
      await this.bot.reply(msg, "错误：！后需要跟命令").catch(() => {});
      return;
    }
    // Check if aborted before starting command
    if (signal?.aborted) {
      throw new Error("Aborted");
    }
    try {
      const result = await this.session?.executeBash(commandLine);
      const output = (
        (result?.output || `命令退出码：${result?.exitCode}`).trim() || "(无输出)"
      ).toString();
      await this.bot.reply(msg, output).catch(() => {});
    } catch (error) {
      if (signal?.aborted) {
        throw new Error("Aborted");
      }
      await this.bot.reply(msg, `命令执行失败：${this.formatError(error)}`).catch(() => {});
    }
  }

  private async handleCompactCommand(msg: IncomingMessage, signal?: AbortSignal): Promise<void> {
    const compactArgs = msg.text.trim().slice(8).trim();

    if (signal?.aborted) {
      throw new Error("Aborted");
    }

    try {
      const result = await this.session?.compact(compactArgs || undefined);
      const stats = this.session?.getSessionStats();
      await this.bot
        .reply(
          msg,
          `Session compacted\nBefore: ${result?.tokensBefore.toLocaleString()} tokens\nCurrent context: ${stats?.tokens.total.toLocaleString()} tokens`,
        )
        .catch(() => {});
    } catch (error) {
      await this.bot.reply(msg, `Compaction failed: ${this.formatError(error)}`).catch(() => {});
    }
  }

  private async handleSessionInfoCommand(msg: IncomingMessage): Promise<void> {
    if (!this.session) {
      await this.bot.reply(msg, "会话未初始化").catch(() => {});
      return;
    }

    const stats = this.session.getSessionStats();
    const model = this.session.model;
    const cwd = this.session.sessionManager.getCwd();
    const sessionName = this.session.sessionName;

    const reply = [
      "Session Info",
      "",
      `File: ${stats.sessionFile?.replace(/\//g, "/") || "N/A"}`,
      `ID: ${stats.sessionId}`,
      `Name: ${sessionName || "(none)"}`,
      "",
      "Messages",
      `User: ${stats.userMessages}`,
      `Assistant: ${stats.assistantMessages}`,
      `Tool Calls: ${stats.toolCalls}`,
      `Tool Results: ${stats.toolResults}`,
      `Total: ${stats.totalMessages}`,
      "",
      "Tokens",
      `Input: ${stats.tokens.input.toLocaleString()}`,
      `Output: ${stats.tokens.output.toLocaleString()}`,
      `Total: ${stats.tokens.total.toLocaleString()}`,
      "",
      `Model: ${model ? `${model.provider}/${model.id}` : "N/A"}`,
    ].join("\n");

    await this.bot.reply(msg, reply).catch(() => {});
  }

  private async handleNameCommand(msg: IncomingMessage): Promise<void> {
    const nameArgs = msg.text.trim().slice(5).trim();

    if (!this.session) {
      await this.bot.reply(msg, "Session not initialized").catch(() => {});
      return;
    }

    if (!nameArgs) {
      // Show current session name
      const currentName = this.session.sessionName;
      await this.bot.reply(msg, `Session name: ${currentName || "(none)"}`).catch(() => {});
      return;
    }

    // Set session name
    this.session.setSessionName(nameArgs);
    await this.bot.reply(msg, `Session name set to: ${nameArgs}`).catch(() => {});
  }

  private formatError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
