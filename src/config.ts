import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const CONFIG_DIR = path.join(os.homedir(), ".wechat-pi");
const CONFIG_FILE_NAME = "config.json";

export interface StoredConfig {
  buildSystemPrompt?: boolean | string;
  maxTextChunk?: number;
  autoStopBridgeOnShutdown?: boolean;
}

export function getConfigPath(): string {
  return path.join(CONFIG_DIR, CONFIG_FILE_NAME);
}

export function loadStoredConfig(): StoredConfig {
  const configPath = getConfigPath();
  try {
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, "utf-8")) as StoredConfig;
    }
  } catch {
    // Ignore parse errors, return empty config
  }
  return {};
}

export function saveStoredConfig(config: StoredConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), { mode: 0o6_0_0 });
}

export function getMaxTextChunk(): number {
  const stored = loadStoredConfig();
  return stored.maxTextChunk ?? 1_024;
}

export function getAutoStopBridgeOnShutdown(): boolean {
  const stored = loadStoredConfig();
  return stored.autoStopBridgeOnShutdown ?? true;
}
