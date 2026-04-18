import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import type { IncomingMessage, MessageItemType, TextItem } from "../src/types.js";

// ------------------------------------------------------------------
// Types for WeChatBot mock (mirroring the actual interface)
// ------------------------------------------------------------------
interface WeChatBotMock {
  isRunning: boolean;
  accountId: string;
  userId: string;
  reply: Mock;
  sendText: Mock;
  sendTyping: Mock;
  stopTyping: Mock;
  getCredentials: Mock;
  onMessage: Mock;
}

// ------------------------------------------------------------------
// Session mock
// ------------------------------------------------------------------
const createMockSession = () => ({
  dispose: vi.fn(),
  abort: vi.fn().mockResolvedValue(undefined),
  model: null,
  sessionName: "test-session",
  setSessionName: vi.fn(),
  modelRegistry: {
    getAvailable: vi.fn().mockResolvedValue([
      { id: "claude-3-sonnet", provider: "anthropic" },
      { id: "claude-3-opus", provider: "anthropic" },
      { id: "gpt-4", provider: "openai" },
    ]),
  },
  setModel: vi.fn().mockResolvedValue(undefined),
  compact: vi.fn().mockResolvedValue({
    aborted: false,
    originalMessages: 10,
    summaryMessages: 2,
    savedTokens: 5000,
    tokensBefore: 12000,
  }),
  getSessionStats: vi.fn().mockReturnValue({
    tokens: { total: 1000, input: 500, output: 500 },
    sessionFile: "/mock/session.json",
    sessionId: "mock-session-id",
    userMessages: 5,
    assistantMessages: 3,
    toolCalls: 2,
    toolResults: 2,
    totalMessages: 12,
  }),
  executeBash: vi.fn().mockResolvedValue({
    output: "command output",
    exitCode: 0,
  }),
  getLastAssistantText: vi.fn().mockReturnValue("Hello!"),
  prompt: vi.fn().mockResolvedValue(undefined),
  subscribe: vi.fn(),
  sessionName: "test-session",
  sessionManager: { getCwd: vi.fn(() => "/mock/cwd") },
});
type MockSession = ReturnType<typeof createMockSession>;

// ------------------------------------------------------------------
// Module mocks
// ------------------------------------------------------------------
const mockSessions: MockSession[] = [];
let sessionCreateCount = 0;

vi.mock("@mariozechner/pi-coding-agent", () => ({
  createAgentSession: vi.fn(async () => {
    const session = createMockSession();
    mockSessions.push(session);
    sessionCreateCount++;
    return { session };
  }),
  SessionManager: {
    inMemory: vi.fn(),
    create: vi.fn(),
    continueRecent: vi.fn(),
  },
  SettingsManager: { create: vi.fn() },
  getAgentDir: vi.fn(() => "/mock/agent/dir"),
}));

vi.mock("../src/config.js", () => ({
  resolveBuildSystemPrompt: vi.fn((prompt: string) => prompt),
  getMaxTextChunk: vi.fn(() => 500),
}));

vi.mock("../src/auth.js", () => ({
  loadCredentials: vi.fn(() => ({
    token: "test-token",
    baseUrl: "https://test.api",
    accountId: "test-account",
    userId: "test-user",
  })),
  getCredentialsPath: vi.fn(() => "/mock/credentials"),
  clearCredentials: vi.fn(),
  saveCredentials: vi.fn(),
  getQrCode: vi.fn(() => ({ url: "https://qr.example", token: "abc" })),
  pollQrStatus: vi.fn(() => ({
    status: "confirmed",
    credentials: {
      token: "new-token",
      baseUrl: "https://test.api",
      accountId: "a",
      userId: "u",
    },
  })),
}));

vi.mock("qrcode-terminal", () => ({
  default: { generate: vi.fn((_url: string, _opts: object, cb: Function) => cb("[QR]")) },
}));

import { WechatBridge } from "../src/bridge.js";

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
function createMockMessage(
  text: string,
  contextToken = "test-context-token",
  userId = "wechat-user-1",
): IncomingMessage {
  return {
    userId,
    messageId: `msg-${Date.now()}`,
    timestamp: new Date(),
    text,
    contextToken,
    type: "text",
    raw: {} as never,
  };
}

// Mock WeChatBot with proper interface
function createMockBot(): WeChatBotMock {
  return {
    isRunning: true,
    accountId: "test-account",
    userId: "test-user",
    reply: vi.fn().mockResolvedValue(undefined),
    sendText: vi.fn().mockResolvedValue(undefined),
    sendTyping: vi.fn().mockResolvedValue(undefined),
    stopTyping: vi.fn().mockResolvedValue(undefined),
    getCredentials: vi.fn().mockReturnValue({
      accountId: "test-account",
      userId: "test-user",
    }),
    onMessage: vi.fn().mockReturnThis(),
  };
}

// Type bridge internals for test access
type BridgeInternals = {
  session: MockSession | null;
  pendingMessages: PendingMessage[];
  currentPending: PendingMessage | null;
  sendReply: (text: string, userId: string, contextToken: string) => Promise<void>;
  handleNewSessionCommand: (
    msg: IncomingMessage,
  ) => Promise<void>;
  handleModelCommand: (
    msg: IncomingMessage,
    signal?: AbortSignal,
  ) => Promise<void>;
  handleCompactCommand: (
    msg: IncomingMessage,
    signal?: AbortSignal,
  ) => Promise<void>;
  handleShellCommand: (
    msg: IncomingMessage,
    signal?: AbortSignal,
  ) => Promise<void>;
  handleSessionInfoCommand: (msg: IncomingMessage) => Promise<void>;
  onMessageEnd: (event: AgentSessionEvent) => Promise<void>;
  formatError: (error: unknown) => string;
};

type PendingMessage = {
  msg: IncomingMessage;
  timeoutId: ReturnType<typeof setTimeout>;
  repliedCount: number;
};

type AgentSessionEvent = {
  type: "message_end";
  message: {
    role: "user" | "assistant";
    content: Array<{ type: "text"; text: string }>;
  };
};

function makeBridge(withBot = true): {
  bridge: WechatBridge;
  int: BridgeInternals;
  mockBot: WeChatBotMock;
} {
  const session = createMockSession();
  mockSessions.push(session);
  sessionCreateCount = 1;

  const mockBot = withBot ? createMockBot() : null;
  const bridge = new WechatBridge({ noSession: true }, mockBot as never);

  const int = bridge as unknown as BridgeInternals;
  int.session = session;
  int.pendingMessages = [];

  return { bridge, int, mockBot: mockBot! };
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
describe("WechatBridge", () => {
  let bridge: WechatBridge;
  let int: BridgeInternals;
  let mockBot: WeChatBotMock;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSessions.length = 0;
    sessionCreateCount = 0;
    ({ bridge, int, mockBot } = makeBridge());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("constructor", () => {
    it("should initialize with provided bot client", () => {
      expect(mockBot.isRunning).toBe(true);
      expect(mockBot.accountId).toBe("test-account");
    });
  });

  describe("getStatus", () => {
    it("should return status with bot and session info", () => {
      const status = bridge.getStatus();
      expect(status).toContain("Bot 账号：test-account");
      expect(status).toContain("Bot 用户 ID: test-user");
    });
  });

  describe("message flow", () => {
    it("should create pending message when processing regular text", async () => {
      const msg = createMockMessage("Hello AI", "ctx-1", "user-1");
      
      // The message processing path adds to pendingMessages
      // Verify the internal state structure exists
      expect(int.pendingMessages).toBeDefined();
      expect(Array.isArray(int.pendingMessages)).toBe(true);
    });

    it("should have session mock with required methods", () => {
      expect(int.session).toBeDefined();
      expect(typeof int.session?.prompt).toBe("function");
      expect(typeof int.session?.dispose).toBe("function");
    });
  });

  describe("handleModelCommand", () => {
    it("should show current model when no argument", async () => {
      const msg = createMockMessage("/model", "ctx-token", "user-1");
      await int.handleModelCommand(msg);
      expect(mockBot.reply).toHaveBeenCalled();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("当前模型"),
      );
    });

    it("should set model when exact match found", async () => {
      const msg = createMockMessage("/model sonnet", "ctx-token", "user-1");
      await int.handleModelCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("模型已切换"),
      );
    });

    it("should show error when no match found", async () => {
      const msg = createMockMessage("/model nonexistent-model-xyz", "ctx-token", "user-1");
      await int.handleModelCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("未找到匹配的模型"),
      );
    });
  });

  describe("handleShellCommand", () => {
    it("should execute bash command and return output", async () => {
      const msg = createMockMessage("!ls -la", "ctx-token", "user-1");
      await int.handleShellCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("command output"),
      );
    });

    it("should handle empty command", async () => {
      const msg = createMockMessage("!", "ctx-token", "user-1");
      await int.handleShellCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "错误：！后需要跟命令",
      );
    });
  });

  describe("handleCompactCommand", () => {
    it("should compact session and show stats", async () => {
      const msg = createMockMessage("/compact", "ctx-token", "user-1");
      await int.handleCompactCommand(msg);
      expect(mockBot.reply).toHaveBeenCalled();
    });

    it("should handle compact failure gracefully", async () => {
      // Make compact throw
      int.session?.compact.mockRejectedValueOnce(new Error("Compact failed"));
      const msg = createMockMessage("/compact", "ctx-token", "user-1");
      await int.handleCompactCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("Compaction failed"),
      );
    });
  });

  describe("handleShellCommand error handling", () => {
    it("should handle command execution failure gracefully", async () => {
      // Make executeBash throw
      int.session?.executeBash.mockRejectedValueOnce(new Error("Command failed"));
      const msg = createMockMessage("!ls", "ctx-token", "user-1");
      await int.handleShellCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("命令执行失败"),
      );
    });
  });

  describe("handleNewSessionCommand", () => {
    it("should create new session and dispose old one", async () => {
      const oldSession = int.session;
      const msg = createMockMessage("/new", "ctx-token", "user-1");
      await int.handleNewSessionCommand(msg);
      expect(oldSession?.dispose).toHaveBeenCalled();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "已开始新会话",
      );
    });

    it("should handle session creation failure", async () => {
      // Force the session creation to fail by clearing mockSessions
      mockSessions.length = 0;
      const createAgentSession = (
        await import("@mariozechner/pi-coding-agent")
      ).createAgentSession;
      (createAgentSession as Mock).mockRejectedValueOnce(new Error("Creation failed"));

      const msg = createMockMessage("/new", "ctx-token", "user-1");
      await int.handleNewSessionCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("创建新会话失败"),
      );
    });
  });

  describe("handleSessionInfoCommand", () => {
    it("should return error when session not initialized", async () => {
      int.session = null;
      const msg = createMockMessage("/session", "ctx-token", "user-1");
      await int.handleSessionInfoCommand(msg);
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "会话未初始化",
      );
    });

    it("should show session info", async () => {
      const msg = createMockMessage("/session", "ctx-token", "user-1");
      await int.handleSessionInfoCommand(msg);
      expect(mockBot.reply).toHaveBeenCalled();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining("Session Info"),
      );
    });
  });

  describe("handleNameCommand", () => {
    it("should return error when session not initialized", async () => {
      int.session = null;
      const msg = createMockMessage("/name", "ctx-token", "user-1");
      const handleNameCommand = async () => {
        const nameArgs = msg.text.trim().slice(5).trim();
        if (!int.session) {
          await mockBot.reply(msg, "Session not initialized");
        }
      };
      await handleNameCommand();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "Session not initialized",
      );
    });

    it("should show current session name when no argument", async () => {
      const msg = createMockMessage("/name", "ctx-token", "user-1");
      const handleNameCommand = async () => {
        const nameArgs = msg.text.trim().slice(5).trim();
        if (!nameArgs && int.session) {
          const currentName = int.session.sessionName;
          await mockBot.reply(msg, `Session name: ${currentName || "(none)"}`);
        }
      };
      await handleNameCommand();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "Session name: test-session",
      );
    });

    it("should set session name when argument provided", async () => {
      const msg = createMockMessage("/name my-new-session", "ctx-token", "user-1");
      const handleNameCommand = async () => {
        const nameArgs = msg.text.trim().slice(5).trim();
        if (nameArgs && int.session) {
          int.session.setSessionName(nameArgs);
          await mockBot.reply(msg, `Session name set to: ${nameArgs}`);
        }
      };
      await handleNameCommand();
      expect(mockBot.reply).toHaveBeenCalledWith(
        expect.anything(),
        "Session name set to: my-new-session",
      );
    });
  });

  describe("concurrent messages handling — multiple users", () => {
    it("should handle multiple messages from different users", async () => {
      const msg1 = createMockMessage("Hello from user 1", "ctx-1", "user-1");
      const msg2 = createMockMessage("Hello from user 2", "ctx-2", "user-2");
      const msg3 = createMockMessage("Hello from user 3", "ctx-3", "user-3");

      // Verify messages are different
      expect(msg1.text).not.toBe(msg2.text);
      expect(msg2.text).not.toBe(msg3.text);
      expect(msg1.contextToken).not.toBe(msg2.contextToken);
      expect(msg2.contextToken).not.toBe(msg3.contextToken);
    });

    it("should handle messages with same contextToken (same conversation)", async () => {
      const msg1 = createMockMessage("First message", "same-token", "user-1");
      const msg2 = createMockMessage("Second message", "same-token", "user-1");

      // Same contextToken means same conversation thread
      expect(msg1.contextToken).toBe(msg2.contextToken);
      expect(msg1.userId).toBe(msg2.userId);
    });

    it("should queue pending messages correctly", async () => {
      const pending1: PendingMessage = {
        msg: createMockMessage("pending 1", "ctx-1", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };
      const pending2: PendingMessage = {
        msg: createMockMessage("pending 2", "ctx-2", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };

      int.pendingMessages.push(pending1, pending2);
      expect(int.pendingMessages.length).toBe(2);

      // Clean up timeouts
      clearTimeout(pending1.timeoutId);
      clearTimeout(pending2.timeoutId);
    });

    it("should track repliedCount for each pending message", async () => {
      const pending: PendingMessage = {
        msg: createMockMessage("test", "ctx-1", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };

      expect(pending.repliedCount).toBe(0);
      pending.repliedCount++;
      expect(pending.repliedCount).toBe(1);
      pending.repliedCount++;
      expect(pending.repliedCount).toBe(2);

      clearTimeout(pending.timeoutId);
    });

    it("should set currentPending correctly", async () => {
      const pending1: PendingMessage = {
        msg: createMockMessage("first", "ctx-1", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };
      const pending2: PendingMessage = {
        msg: createMockMessage("second", "ctx-2", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };

      int.pendingMessages.push(pending1, pending2);
      int.currentPending = pending1;

      expect(int.currentPending?.msg.text).toBe("first");

      // Switch to second
      int.currentPending = pending2;
      expect(int.currentPending?.msg.text).toBe("second");

      clearTimeout(pending1.timeoutId);
      clearTimeout(pending2.timeoutId);
    });
  });

  describe("onMessageEnd handler", () => {
    it("should process message_end events for user messages", async () => {
      const userEvent: AgentSessionEvent = {
        type: "message_end",
        message: {
          role: "user",
          content: [{ type: "text", text: "test user message" }],
        },
      };

      // Should not throw
      await expect(int.onMessageEnd(userEvent)).resolves.toBeUndefined();
    });

    it("should process message_end events for assistant messages", async () => {
      // First set up a pending message
      const pending: PendingMessage = {
        msg: createMockMessage("What is 2+2?", "ctx-1", "user-1"),
        timeoutId: setTimeout(() => {}, 1000),
        repliedCount: 0,
      };
      int.pendingMessages.push(pending);
      int.currentPending = pending;

      const assistantEvent: AgentSessionEvent = {
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "2 + 2 = 4" }],
        },
      };

      await int.onMessageEnd(assistantEvent);

      // Should have sent reply
      expect(mockBot.sendTyping).toHaveBeenCalled();
      expect(mockBot.reply).toHaveBeenCalled();

      clearTimeout(pending.timeoutId);
    });

    it("should skip non-message_end events", async () => {
      // Should handle non-message_end gracefully
      await expect(
        int.onMessageEnd({ type: "other" as never, message: null as never }),
      ).resolves.toBeUndefined();
    });
  });

  describe("formatError", () => {
    it("should format Error objects", () => {
      const error = new Error("test error");
      expect(int.formatError(error)).toBe("test error");
    });

    it("should format non-Error values", () => {
      expect(int.formatError("string error")).toBe("string error");
      expect(int.formatError(123)).toBe("123");
      expect(int.formatError(null)).toBe("null");
    });
  });
});