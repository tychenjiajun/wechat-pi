import { setTimeout as delay } from 'node:timers/promises';
import { getCredentialsPath } from './auth.js';
import { SessionExpiredError, WeixinClient } from './client.js';
import type { ImageDecryptParams, IncomingMessage } from './types.js';
import type {
  ImageContent,
  AssistantMessage,
  TextContent,
} from '@mariozechner/pi-ai';
import type { AgentSessionEvent } from '@mariozechner/pi-coding-agent';
import {
  type AgentSession,
  createAgentSession,
  SessionManager,
  SettingsManager,
  getAgentDir,
} from '@mariozechner/pi-coding-agent';


type NotificationLevel = 'info' | 'warning' | 'error';

const POLL_RETRY_BASE_MS = 1_000;
const POLL_RETRY_MAX_MS = 10_000;
const POLL_INTERVAL_MS = 1_000;
const PREVIEW_LIMIT = 60;

export interface BridgeOptions {
  noSession?: boolean;
  sessionDir?: string;
  workDir?: string;
  verbose?: boolean;
}

export interface BridgeAuth {
  client: WeixinClient;
  userId: string;
  accountId: string;
}

interface PendingMessage {
  promise: Promise<string>;
  abortController: AbortController;
}

export class WechatBridge {
  private session: AgentSession | null = null;
  private pollAbortController: AbortController | null = null;

  // Cache of pending message promises by contextToken to avoid duplicates
  private pendingMessages: Map<string, PendingMessage> = new Map();

  /** Resolves when agent_end event is emitted, extracting assistant text from messages */
  private _waitForAgentEnd(
    session: AgentSession,
    expectedUserText: string,
    signal?: AbortSignal,
  ): {
    promise: Promise<string | null>;
    unsubscribe: () => void;
  } {
    let resolve: ((value: string | null) => void) | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const onTimeout = () => {
      timeoutId = undefined;
      if (resolve) {
        resolve('超时（超过 1 小时）');
      }
    };

    const promise = new Promise<string | null>((res) => {
      resolve = res;
      // Set 1 hour timeout
      timeoutId = setTimeout(onTimeout, 60 * 60 * 1000);
    });

    const clearResources = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };

    const cleanup = () => {
      clearResources();
      unsubscribe();
    };

    // Handle abort
    signal?.addEventListener('abort', () => {
      cleanup();
      resolve?.('已取消消息处理，等待下一条指令');
    });

    const listener = (event: AgentSessionEvent) => {
      if (event.type === 'agent_end') {
        // Check if any user message in the context matches what we sent
        const idx = event.messages.findLastIndex((m) => {
          if (m.role !== 'user') return false;
          const contentArray = Array.isArray(m.content)
            ? m.content
            : [m.content];
          return contentArray.some(
            (c): c is TextContent =>
              typeof c === 'object' &&
              c !== null &&
              c.type === 'text' &&
              c.text === expectedUserText,
          );
        });

        if (idx === -1) {
          return; // Skip, this is not our response
        }

        const nextAssistant = event.messages
          .slice(idx)
          .filter((m): m is AssistantMessage => m.role === 'assistant')
          .at(0);

        if (nextAssistant) {
          const textBlocks = nextAssistant.content.filter(
            (c): c is TextContent => c.type === 'text',
          );
          const text = textBlocks.map((c) => c.text).join('\n\n');
          resolve?.(text || null);
        } else {
          resolve?.(null);
        }
        cleanup();
      }
    };

    const unsubscribe = session.subscribe(listener);

    return { promise, unsubscribe: cleanup };
  }

  constructor(
    private readonly options: BridgeOptions,
    private readonly auth: BridgeAuth,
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

    this.pollAbortController = new AbortController();
    this.log('微信桥接已启动', 'info');

    void this.pollMessages();
  }

  async stop(): Promise<void> {
    this.pollAbortController?.abort();
    this.pollAbortController = null;

    // Abort all pending messages
    for (const pending of this.pendingMessages.values()) {
      pending.abortController.abort();
    }
    this.pendingMessages.clear();

    if (this.session) {
      await this.session.abort().catch(() => {});
      this.session.dispose();
      this.session = null;
    }

    this.log('微信桥接已停止', 'info');
  }

  getStatus(): string {
    const lines = [
      `凭证状态：ready`,
      `Bot 账号：${this.auth.accountId}`,
      `Bot 用户 ID: ${this.auth.userId}`,
      `待处理消息：${this.pendingMessages.size}`,
      `凭证路径：${getCredentialsPath()}`,
    ];
    return lines.join('\n');
  }

  private async pollMessages(): Promise<void> {
    let retryDelayMs = POLL_RETRY_BASE_MS;

    while (true) {
      try {
        const messages = await this.auth.client.getUpdates(
          this.pollAbortController?.signal,
        );
        retryDelayMs = POLL_RETRY_BASE_MS;

        if (messages.length > 0) {
          await Promise.all([
            Promise.any(messages.map((message) => this.handleMessage(message))),
            new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS)),
          ]);
        }

        if (this.verbose && messages.length > 0) {
          this.log(`收到微信消息，已处理：${messages.length}`, 'info');
        }
      } catch (error) {
        if (this.isAbortError(error)) {
          break;
        }

        if (error instanceof SessionExpiredError) {
          this.log('微信 session 已过期，请重新执行 login', 'error');
          await this.stop();
          break;
        }

        await delay(retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, POLL_RETRY_MAX_MS);
      }
    }
  }

  private async handleMessage(message: IncomingMessage): Promise<void> {
    const { contextToken, userId, text, image } = message;

    // Check if this message is already being processed
    if (this.pendingMessages.has(contextToken)) {
      await this.pendingMessages.get(contextToken)!.promise;
      return;
    }

    const abortController = new AbortController();
    const pending: PendingMessage = {
      promise: this.processMessage(
        userId,
        contextToken,
        text,
        image,
        abortController.signal,
      ),
      abortController,
    };
    this.pendingMessages.set(contextToken, pending);

    try {
      await pending.promise;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || error.message === 'Aborted')
      ) {
        await this.sendReply(
          '已取消消息处理，等待下一条指令',
          userId,
          contextToken,
        );
      } else {
        throw error;
      }
    } finally {
      this.pendingMessages.delete(contextToken);
    }
  }

  private async processMessage(
    userId: string,
    contextToken: string,
    text: string,
    image: ImageDecryptParams | undefined,
    signal?: AbortSignal,
  ): Promise<string> {
    let reply: string;

    // Check if already aborted
    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    // Handle shell commands
    if (text.trim().startsWith('!')) {
      reply = await this.handleShellCommand(text, signal);
    }
    // Handle /new command
    else if (text.trim() === '/new') {
      reply = await this.handleNewSessionCommand();
    }
    // Handle /model command
    else if (text.trim().startsWith('/model')) {
      reply = await this.handleModelCommand(text, signal);
    }
    // Handle /compact command
    else if (text.trim().startsWith('/compact')) {
      reply = await this.handleCompactCommand(text, signal);
    }
    // Send to agent for processing
    else {
      await this.auth.client.sendTyping(userId, contextToken).catch(() => {});
      const images = await this.maybeDownloadImage(image);
      this.log(`处理消息：${text}`, 'info');

      // Listen for agent_end event to get the response
      const { promise } = this._waitForAgentEnd(this.session!, text, signal);
      await this.session?.prompt(text, {
        ...(images && { images }),
        streamingBehavior: 'followUp',
      });
      const result = await promise;
      reply = result ?? `Pi 没有产出可发送的文本回复`;
    }

    // Check again before sending reply
    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    await this.sendReply(reply, userId, contextToken);
    return reply;
  }

  private async handleNewSessionCommand(): Promise<string> {
    try {
      // Abort all pending messages first
      for (const pending of this.pendingMessages.values()) {
        pending.abortController.abort();
      }
      this.pendingMessages.clear();

      await this.session?.abort().catch(() => {});
      this.session?.dispose();
      this.session = await this.createSession();
      this.log('已切换到新会话', 'info');
      return '已开始新会话';
    } catch (error) {
      const errorMsg = `创建新会话失败：${this.formatError(error)}`;
      this.log(errorMsg, 'error');
      return errorMsg;
    }
  }

  private async handleModelCommand(
    text: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const modelArgs = text.trim().slice(6).trim();

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    if (!modelArgs) {
      const model = this.session?.model;
      return `当前模型：${model ? `${model.provider}/${model.id}` : '未设置'}`;
    }

    const availableModels = await this.session?.modelRegistry.getAvailable();
    const [searchProvider, searchId] = modelArgs.toLowerCase().split(/[ /]/);
    this.log(
      `搜索模型：${modelArgs}, searchProvider: ${searchProvider}, searchId: ${searchId}`,
      'info',
    );
    let matches =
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

    this.log(`matches: ${matches.length}`, 'info');

    if (matches.length === 0) {
      matches =
        searchId && searchProvider
          ? (availableModels?.filter(
              (m) =>
                m.id.toLowerCase().includes(searchId) ||
                m.provider.toLowerCase().includes(searchProvider),
            ) ?? [])
          : searchProvider
            ? (availableModels?.filter((m) =>
                m.id.toLowerCase().includes(searchProvider),
              ) ?? [])
            : [];
    }

    if (matches.length === 0) {
      return `未找到匹配的模型：\`${modelArgs}\``;
    } else if (matches.length === 1 && matches[0]) {
      const matched = matches[0];
      try {
        await this.session?.setModel(matched);
        return `模型已切换：${matched.provider}/${matched.id}`;
      } catch {
        return `设置模型失败`;
      }
    } else {
      const modelList = matches
        .slice(0, 10)
        .map((m) => `- ${m.provider}/${m.id}`)
        .join('\n');
      const extraInfo =
        matches.length > 10 ? `\n\n还有 ${matches.length - 10} 个匹配...` : '';
      return `找到 ${matches.length} 个匹配的模型:\n\n${modelList}${extraInfo}`;
    }
  }

  private async handleShellCommand(
    text: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const commandLine = text.slice(1).trim();
    if (!commandLine) {
      return '错误：！后需要跟命令';
    }
    // Check if aborted before starting command
    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    try {
      const result = await this.session?.executeBash(commandLine);
      return (
        (result?.output || `命令退出码：${result?.exitCode}`).trim() ||
        '(无输出)'
      );
    } catch (error) {
      if (signal?.aborted) {
        throw new Error('Aborted');
      }
      return `命令执行失败：${this.formatError(error)}`;
    }
  }

  private async handleCompactCommand(
    text: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const compactArgs = text.trim().slice(8).trim();

    if (signal?.aborted) {
      throw new Error('Aborted');
    }

    try {
      const result = await this.session?.compact(compactArgs || undefined);
      const stats = this.session?.getSessionStats();
      return `会话已压缩\n压缩前：${result?.tokensBefore} tokens\n当前上下文：${stats?.tokens.total} tokens`;
    } catch (error) {
      return `压缩失败：${this.formatError(error)}`;
    }
  }

  private async sendReply(
    text: string,
    userId: string,
    contextToken: string,
  ): Promise<void> {
    await this.auth.client.sendTyping(userId, contextToken).catch(() => {});
    await this.auth.client.sendText(text, userId, contextToken);
  }

  private summarizePreview(text: string): string {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.length <= PREVIEW_LIMIT) {
      return normalized;
    }
    return `${normalized.slice(0, PREVIEW_LIMIT - 1)}…`;
  }

  private formatError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
  }

  private async maybeDownloadImage(
    image: ImageDecryptParams | undefined,
  ): Promise<ImageContent[] | undefined> {
    if (!image?.encryptQueryParam || !image?.aesKey) return undefined;
    try {
      const { data, mimeType } = await this.auth.client.downloadImage(
        image.encryptQueryParam,
        image.aesKey,
      );
      if (this.verbose) {
        this.log(`图片已下载：${mimeType}`, 'info');
      }
      return [{ type: 'image', data, mimeType }];
    } catch (error) {
      this.log(`图片下载失败：${this.formatError(error)}`, 'warning');
      return undefined;
    }
  }
}
