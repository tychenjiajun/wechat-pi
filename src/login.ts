import { setTimeout as delay } from 'node:timers/promises';
import qrcode from 'qrcode-terminal';
import {
  clearCredentials,
  getCredentialsPath,
  getQrCode,
  loadCredentials,
  pollQrStatus,
  saveCredentials,
} from './auth.js';
import { WeixinClient } from './client.js';
import type { Credentials } from './types.js';

const QR_POLL_INTERVAL_MS = 2_000;

export interface LoginResult {
  client: WeixinClient;
  userId: string;
  accountId: string;
}

export function loadClientFromDisk(): LoginResult | null {
  const creds = loadCredentials();
  if (!creds) return null;
  const client = new WeixinClient(creds);
  return { client, userId: creds.userId, accountId: creds.accountId };
}

export async function login(force = false): Promise<LoginResult | null> {
  if (!force) {
    const cached = loadClientFromDisk();
    if (cached) {
      console.log(
        `[wechat/info] 已加载本地微信凭证: ${getCredentialsPath()}`,
      );
      return cached;
    }
  }

  try {
    const qr = await getQrCode();
    const qrText = await renderQrCode(qr.url);
    console.log(
      `[wechat/info] 请用微信扫码登录：\n\n${qrText}\n\n二维码链接：${qr.url}`,
    );

    let lastStatus: 'wait' | 'scaned' | 'confirmed' | 'expired' | null = null;

    while (true) {
      await delay(QR_POLL_INTERVAL_MS);
      const result = await pollQrStatus(qr.token);

      if (result.status === lastStatus) {
        continue;
      }
      lastStatus = result.status;

      if (result.status === 'scaned') {
        console.log('[wechat/info] 已扫码，请在手机上确认登录');
        continue;
      }

      if (result.status === 'confirmed' && result.credentials) {
        saveCredentials(result.credentials);
        return buildLoginResult(result.credentials);
      }

      if (result.status === 'expired') {
        console.error('[wechat/error] 二维码已过期，请重新执行 login');
        return null;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[wechat/error] 微信登录失败: ${message}`);
    return null;
  }
}

export async function logout(): Promise<void> {
  clearCredentials();
  console.log(`[wechat/info] 已清除微信凭证: ${getCredentialsPath()}`);
}

export function renderQrCode(url: string): Promise<string> {
  return new Promise((resolve) => {
    qrcode.generate(url, { small: true }, (code) => resolve(code));
  });
}

function buildLoginResult(creds: Credentials): LoginResult {
  return {
    client: new WeixinClient(creds),
    userId: creds.userId,
    accountId: creds.accountId,
  };
}
