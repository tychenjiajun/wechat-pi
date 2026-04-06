import type { WeChatBot, IncomingMessage } from '@wechatbot/wechatbot';
import type { AssistantMessage, TextContent } from '@mariozechner/pi-ai';
import type { AgentSessionEvent } from '@mariozechner/pi-coding-agent';
import {
  type AgentSession,
  createAgentSession,
  SessionManager,
  SettingsManager,
  getAgentDir,
} from '@mariozechner/pi-coding-agent';

type NotificationLevel = 'info' | 'warning' | 'error';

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
    if (event.type !== 'message_end') return;

    const message = event.message;

    if (message.role === 'user') {
      // Find the matching pending message and set as current
      const contentArray = Array.isArray(message.content)
        ? message.content
        : [message.content];
      const userText = contentArray
        .filter(
          (c): c is TextContent =>
            typeof c === 'object' && c !== null && c.type === 'text',
        )
        .map((c) => c.text)
        .join('\n');

      const pendingResult = this.pendingMessages.find(
        (pending) => pending.msg.text === userText,
      );
      if (pendingResult) {
        this.currentPending = pendingResult;
        this.log(`开始处理用户消息：${userText}`, 'info');
      }
      return;
    }

    if (message.role === 'assistant') {
      // Reply to the current pending message
      if (!this.currentPending) return;

      const assistantMsg = message as AssistantMessage;
      const textBlocks = assistantMsg.content.filter(
        (c): c is TextContent => c.type === 'text',
      );
      const reply = textBlocks.map((c) => c.text).join('\n\n');

      if (reply.trim()) {
        await this.bot
          .sendTyping(this.currentPending.msg.userId)
          .catch(() => {});
        await this.bot.reply(this.currentPending.msg, reply).catch(() => {});
        this.currentPending.repliedCount++;
        this.log(
          `已回复助手消息（第 ${this.currentPending.repliedCount} 条）`,
          'info',
        );
      }
      return;
    }
  }

  /** Process agent_end events to cleanup pending messages */
  private async onAgentEnd(event: AgentSessionEvent): Promise<void> {
    if (event.type !== 'agent_end') return;

    // Use currentPending if set, otherwise try to find by text
    const pendingResult =
      this.currentPending ??
      this.pendingMessages.find((pending) => {
        const msgIdx = event.messages.findLastIndex((m) => {
          if (m.role !== 'user') return false;
          const contentArray = Array.isArray(m.content)
            ? m.content
            : [m.content];
          return contentArray.some(
            (c): c is TextContent =>
              typeof c === 'object' &&
              c !== null &&
              c.type === 'text' &&
              c.text === pending.msg.text,
          );
        });
        return msgIdx !== -1;
      });

    if (!pendingResult) return;

    // Clear timeout and remove from pending queue
    clearTimeout(pendingResult.timeoutId);

    // If no assistant messages were replied, send fallback
    if (pendingResult.repliedCount === 0) {
      await this.bot
        .reply(pendingResult.msg, 'Pi 没有产出可发送的文本回复')
        .catch(() => {});
    }

    const pendingIdx = this.pendingMessages.findIndex(
      (p) => p === pendingResult,
    );
    if (pendingIdx !== -1) {
      this.pendingMessages.splice(pendingIdx, 1);
    }

    // Clear current pending reference
    if (this.currentPending === pendingResult) {
      this.currentPending = null;
    }
  }

  constructor(
    private readonly options: BridgeOptions,
    private readonly bot: WeChatBot,
  ) {}

  private log(message: string, level: NotificationLevel = 'info'): void {
    const printer = level === 'error' ? console.error : console.log;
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
      this.log('Pi AgentSession 已初始化', 'info');
    } catch (error) {
      this.log(
        `Pi AgentSession 初始化失败：${this.formatError(error)}`,
        'error',
      );
      this.session = null;
      return;
    }

    this.log('微信桥接已启动', 'info');

    // Subscribe to message_end events for faster replies
    this.session!.subscribe((event: AgentSessionEvent) => {
      if (event.type === 'message_end') {
        void this.onMessageEnd(event).catch((err) => {
          this.log(`Error in onMessageEnd: ${this.formatError(err)}`, 'error');
        });
      } else if (event.type === 'agent_end') {
        void this.onAgentEnd(event).catch((err) => {
          this.log(`Error in onAgentEnd: ${this.formatError(err)}`, 'error');
        });
      }
    });

    // Register message handler using SDK's event system
    this.bot.onMessage(async (msg) => {
      try {
        await this.processMessage(msg);
      } catch (error) {
        this.log(`处理消息时出错：${this.formatError(error)}`, 'error');
      }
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
        await this.bot
          .reply(pending.msg, `Aborted: ${pending.msg.text}`)
          .catch(() => {});
      }
    }
    this.pendingMessages = [];
    this.currentPending = null;

    this.log('微信桥接已停止', 'info');
  }

  getStatus(): string {
    const botStatus = this.bot.isRunning ? 'running' : 'stopped';
    const credentials = this.bot.getCredentials();
    const lines = [
      `凭证状态：${botStatus}`,
      `Bot 账号：${credentials?.accountId || 'N/A'}`,
      `Bot 用户 ID: ${credentials?.userId || 'N/A'}`,
      `Agent 会话：${this.session ? 'active' : 'inactive'}`,
    ];
    return lines.join('\n');
  }

  private async processMessage(msg: IncomingMessage): Promise<void> {
    const abortController = new AbortController();
    const { signal } = abortController;
    const trimmed = msg.text.trim();

    // Handle shell commands
    if (trimmed.startsWith('!')) {
      await this.handleShellCommand(msg, signal);
      return;
    }
    // Handle /new command
    if (trimmed === '/new') {
      await this.handleNewSessionCommand(msg);
      return;
    }
    // Handle /model command
    if (trimmed.startsWith('/model')) {
      await this.handleModelCommand(msg, signal);
      return;
    }
    // Handle /compact command
    if (trimmed.startsWith('/compact')) {
      await this.handleCompactCommand(msg, signal);
      return;
    }

    // Send to agent for processing
    // If there are pending messages, abort them first
    if (this.pendingMessages.length > 0) {
      this.log('新会话开始，终止所有待处理的消息', 'info');
      for (const pending of this.pendingMessages) {
        clearTimeout(pending.timeoutId);
        await this.bot
          .reply(pending.msg, `Aborted: ${pending.msg.text}`)
          .catch(() => {});
      }
      this.pendingMessages = [];
      this.currentPending = null;
      await this.session?.abort().catch(() => {});
    }

    await this.bot.sendTyping(msg.userId).catch(() => {});
    this.log(`处理消息：${msg.text}`, 'info');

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
              await this.bot.reply(msg, '超时（超过 1 小时）').catch(() => {});
            }
          }
        },
        60 * 60 * 1000,
      ),
      repliedCount: 0,
    };

    // Add to pending queue BEFORE calling prompt to handle synchronous agent_end
    this.pendingMessages.push(pending);

    await this.session?.prompt(msg.text, {
      streamingBehavior: 'followUp',
    });

    // Note: We don't remove pending here - onAgentEnd handles cleanup
    // message_end events handle replies, agent_end handles removal
  }

  private async handleNewSessionCommand(msg: IncomingMessage): Promise<void> {
    try {
      // Clear timeouts and reply all pending messages as aborted
      for (const pending of this.pendingMessages) {
        clearTimeout(pending.timeoutId);
        await this.bot
          .reply(pending.msg, `Aborted: ${pending.msg.text}`)
          .catch(() => {});
      }
      this.pendingMessages = [];
      this.currentPending = null;

      await this.session?.abort().catch(() => {});
      this.session?.dispose();
      this.session = await this.createSession();
      this.log('已切换到新会话', 'info');
      await this.bot.reply(msg, '已开始新会话').catch(() => {});
    } catch (error) {
      const errorMsg = `创建新会话失败：${this.formatError(error)}`;
      this.log(errorMsg, 'error');
      await this.bot.reply(msg, errorMsg).catch(() => {});
    }
  }

  private async handleModelCommand(
    msg: IncomingMessage,
    signal?: AbortSignal,
  ): Promise<void> {
    const modelArgs = msg.text.trim().slice(6).trim();

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    if (!modelArgs) {
      const model = this.session?.model;
      await this.bot
        .reply(
          msg,
          `当前模型：${model ? `${model.provider}/${model.id}` : '未设置'}`,
        )
        .catch(() => {});
      return;
    }

    const availableModels = await this.session?.modelRegistry.getAvailable();
    const [searchProvider, searchId] = modelArgs.toLowerCase().split(/[ /]/);
    this.log(
      `搜索模型：${modelArgs}, searchProvider: ${searchProvider}, searchId: ${searchId}`,
      'info',
    );

    const initialMatches =
      searchId && searchProvider
        ? (availableModels?.filter(
            (m) =>
              m.id.toLowerCase().includes(searchId) &&
              m.provider.toLowerCase().includes(searchProvider),
          ) ?? [])
        : searchProvider
          ? (availableModels?.filter((m) =>
              m.provider.toLowerCase().includes(searchProvider),
            ) ?? [])
          : [];

    this.log(`matches: ${initialMatches.length}`, 'info');

    const matches =
      initialMatches.length === 0
        ? searchId && searchProvider
          ? (availableModels?.filter(
              (m) =>
                m.id.toLowerCase().includes(searchId) ||
                m.provider.toLowerCase().includes(searchProvider),
            ) ?? [])
          : searchProvider
            ? (availableModels?.filter((m) =>
                m.id.toLowerCase().includes(searchProvider),
              ) ?? [])
            : []
        : initialMatches;

    if (matches.length === 0) {
      await this.bot
        .reply(msg, `未找到匹配的模型：\`${modelArgs}\``)
        .catch(() => {});
    } else if (matches.length === 1 && matches[0]) {
      const matched = matches[0];
      try {
        await this.session?.setModel(matched);
        await this.bot
          .reply(msg, `模型已切换：${matched.provider}/${matched.id}`)
          .catch(() => {});
      } catch {
        await this.bot.reply(msg, `设置模型失败`).catch(() => {});
      }
    } else {
      const modelList = matches
        .slice(0, 10)
        .map((m) => `- ${m.provider}/${m.id}`)
        .join('\n');
      const extraInfo =
        matches.length > 10 ? `\n\n还有 ${matches.length - 10} 个匹配...` : '';
      await this.bot
        .reply(
          msg,
          `找到 ${matches.length} 个匹配的模型:\n\n${modelList}${extraInfo}`,
        )
        .catch(() => {});
    }
  }

  private async handleShellCommand(
    msg: IncomingMessage,
    signal?: AbortSignal,
  ): Promise<void> {
    const commandLine = msg.text.slice(1).trim();
    if (!commandLine) {
      await this.bot.reply(msg, '错误：！后需要跟命令').catch(() => {});
      return;
    }
    // Check if aborted before starting command
    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    try {
      const result = await this.session?.executeBash(commandLine);
      const output = (
        (result?.output || `命令退出码：${result?.exitCode}`).trim() ||
        '(无输出)'
      ).toString();
      await this.bot.reply(msg, output).catch(() => {});
    } catch (error) {
      if (signal?.aborted) {
        throw new Error('Aborted');
      }
      await this.bot
        .reply(msg, `命令执行失败：${this.formatError(error)}`)
        .catch(() => {});
    }
  }

  private async handleCompactCommand(
    msg: IncomingMessage,
    signal?: AbortSignal,
  ): Promise<void> {
    const compactArgs = msg.text.trim().slice(8).trim();

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    try {
      const result = await this.session?.compact(compactArgs || undefined);
      const stats = this.session?.getSessionStats();
      await this.bot
        .reply(
          msg,
          `会话已压缩\n压缩前：${result?.tokensBefore} tokens\n当前上下文：${stats?.tokens.total} tokens`,
        )
        .catch(() => {});
    } catch (error) {
      await this.bot
        .reply(msg, `压缩失败：${this.formatError(error)}`)
        .catch(() => {});
    }
  }

  private formatError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
