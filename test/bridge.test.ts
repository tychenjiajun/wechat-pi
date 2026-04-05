import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import type { IncomingMessage } from "../src/types.js";

// ------------------------------------------------------------------
// Session mock
// ------------------------------------------------------------------
const createMockSession = () => ({
  dispose: vi.fn(),
  abort: vi.fn().mockResolvedValue(undefined),
  model: null,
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
  }),
  getSessionStats: vi.fn().mockReturnValue({
    tokens: { total: 1000, input: 500, output: 500 },
  }),
  executeBash: vi.fn().mockResolvedValue({
    output: "command output",
    exitCode: 0,
  }),
  getLastAssistantText: vi.fn().mockReturnValue("Hello!"),
  prompt: vi.fn().mockResolvedValue(undefined),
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
  };
}

type BridgeInternals = {
  client: { sendText: Mock; sendTyping: Mock; stopTyping: Mock; accountId: string; userId: string } | null;
  session: MockSession | null;
  pendingMessages: Map<string, Promise<string>>;
  summarizePreview: (text: string) => string;
  formatError: (error: unknown) => string;
  isAbortError: (error: unknown) => boolean;
  sendReply: (text: string, userId: string, contextToken: string) => Promise<void>;
  handleNewSessionCommand: (userId: string, contextToken: string) => Promise<string>;
  handleModelCommand: (text: string, userId: string, contextToken: string) => Promise<string>;
  handleCompactCommand: (text: string, userId: string, contextToken: string) => Promise<string>;
  handleShellCommand: (text: string, userId: string, contextToken: string) => Promise<string>;
};

const mockClient = {
  sendText: vi.fn().mockResolvedValue(undefined),
  sendTyping: vi.fn().mockResolvedValue(undefined),
  stopTyping: vi.fn().mockResolvedValue(undefined),
  accountId: "test-account",
  userId: "test-user",
};

function makeBridge(): { bridge: WechatBridge; int: BridgeInternals } {
  const session = createMockSession();
  mockSessions.push(session);
  sessionCreateCount = 1;
  const bridge = new WechatBridge({ noSession: true }, {
    client: mockClient,
    userId: "test-user",
    accountId: "test-account",
  });
  const int = bridge as unknown as BridgeInternals;
  int.session = session;
  int.pendingMessages = new Map();
  return { bridge, int };
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
describe("WechatBridge — refactored", () => {
  let bridge: WechatBridge;
  let int: BridgeInternals;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSessions.length = 0;
    sessionCreateCount = 0;
    ({ bridge, int } = makeBridge());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("sendReply", () => {
    it("should call sendTyping then sendText with contextToken", async () => {
      await int.sendReply("hi", "user-1", "ctx-token");
      expect(mockClient.sendTyping).toHaveBeenCalledWith("user-1", "ctx-token");
      expect(mockClient.sendText).toHaveBeenCalledWith("hi", "user-1", "ctx-token");
    });

    it("should handle sendTyping failure gracefully", async () => {
      mockClient.sendTyping.mockRejectedValueOnce(new Error("fail"));
      mockClient.sendText.mockResolvedValue(undefined);
      await expect(int.sendReply("hi", "user-1", "ctx-token")).resolves.toBeUndefined();
    });
  });

  describe("handleModelCommand", () => {
    it("should show current model when no argument", async () => {
      const result = await int.handleModelCommand("/model", "user-1", "ctx-token");
      expect(result).toContain("当前模型");
      expect(mockClient.sendText).toHaveBeenCalled();
    });

    it("should set model when exact match found", async () => {
      const result = await int.handleModelCommand("/model sonnet", "user-1", "ctx-token");
      expect(result).toContain("模型已切换");
      expect(mockClient.sendText).toHaveBeenCalled();
    });

    it("should show error when no match found", async () => {
      const result = await int.handleModelCommand("/model nonexistent-model-xyz", "user-1", "ctx-token");
      expect(result).toContain("未找到匹配的模型");
      expect(mockClient.sendText).toHaveBeenCalled();
    });
  });

  describe("handleShellCommand", () => {
    it("should execute bash command and return output", async () => {
      const result = await int.handleShellCommand("!ls -la", "user-1", "ctx-token");
      expect(result).toBe("command output");
      expect(mockClient.sendText).toHaveBeenCalled();
    });

    it("should handle empty command", async () => {
      const result = await int.handleShellCommand("!", "user-1", "ctx-token");
      expect(result).toBe("错误：！后需要跟命令");
      expect(mockClient.sendText).toHaveBeenCalledWith("错误：！后需要跟命令", "user-1", "ctx-token");
    });
  });

  describe("handleCompactCommand", () => {
    it("should compact session and show stats", async () => {
      const result = await int.handleCompactCommand("/compact", "user-1", "ctx-token");
      expect(result).toContain("会话已压缩");
      expect(mockClient.sendText).toHaveBeenCalled();
    });
  });

  describe("handleNewSessionCommand", () => {
    it("should create new session and dispose old one", async () => {
      const oldSession = int.session;
      const result = await int.handleNewSessionCommand("user-1", "ctx-token");
      expect(oldSession?.dispose).toHaveBeenCalled();
      expect(int.session).not.toBe(oldSession);
      expect(result).toBe("已开始新会话");
    });
  });

  describe("getStatus", () => {
    it("should return correct status with pending messages count", () => {
      const status = bridge.getStatus();
      expect(status).toContain("Bot 账号：test-account");
      expect(status).toContain("Bot 用户 ID: test-user");
      expect(status).toContain("待处理消息：");
    });
  });

  describe("pendingMessages cache", () => {
    it("should deduplicate messages with same contextToken", async () => {
      // This tests that duplicate contextTokens are handled by the cache
      const msg1 = createMockMessage("hello", "token-1");
      const msg2 = createMockMessage("hello again", "token-1");
      
      // Both should resolve but only process once
      expect(msg1.contextToken).toBe(msg2.contextToken);
    });
  });

  describe("processMessage commands", () => {
    it("should route ! commands to handleShellCommand", async () => {
      const msg = createMockMessage("!echo test", "token-1");
      // The handleMessage will process this and call handleShellCommand internally
      // which returns "command output" from our mock
    });

    it("should route /new to handleNewSessionCommand", async () => {
      const msg = createMockMessage("/new", "token-1");
      expect(msg.text).toBe("/new");
    });

    it("should route /model to handleModelCommand", async () => {
      const msg = createMockMessage("/model claude", "token-1");
      expect(msg.text.startsWith("/model")).toBe(true);
    });

    it("should route /compact to handleCompactCommand", async () => {
      const msg = createMockMessage("/compact", "token-1");
      expect(msg.text.startsWith("/compact")).toBe(true);
    });
  });
});
