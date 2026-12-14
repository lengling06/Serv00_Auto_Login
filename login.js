const fs = require('fs');
const { Client } = require('ssh2');

const CONNECT_TIMEOUT_MS = 20000;
const OVERALL_TIMEOUT_MS = 30000;
const TELEGRAM_TIMEOUT_MS = 15000;
const TELEGRAM_MAX_LENGTH = 4000;

function formatToISO(date) {
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

function getBeijingTimeString(date = new Date()) {
  return formatToISO(new Date(date.getTime() + 8 * 60 * 60 * 1000));
}

function delayTime(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getAccounts() {
  const accountsJson = process.env.ACCOUNTS_JSON?.trim() || fs.readFileSync('accounts.json', 'utf-8');
  const accounts = JSON.parse(accountsJson);

  if (!Array.isArray(accounts)) {
    throw new Error('ACCOUNTS_JSON 必须是 JSON 数组');
  }

  return accounts;
}

function resolveHost(account) {
  if (account.host && String(account.host).trim()) {
    return String(account.host).trim();
  }
  if (account.panelnum !== undefined && account.panelnum !== null && String(account.panelnum).trim() !== '') {
    return `s${String(account.panelnum).trim()}.serv00.com`;
  }
  throw new Error('缺少 host 或 panelnum 配置');
}

function loginViaSSH(account) {
  const username = String(account.username || '').trim();
  if (!username) {
    return Promise.reject(new Error('缺少 username 配置'));
  }

  let host;
  try {
    host = resolveHost(account);
  } catch (err) {
    return Promise.reject(err);
  }

  const port = Number(account.port) || 22;

  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;
    let passwordAttempts = 0;
    let authHint = '';
    let bannerText = '';

    const finishSuccess = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.end();
      resolve(result);
    };

    const finishError = err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.end();
      const baseMsg = authHint || err?.message || String(err);
      const extraBanner = bannerText ? ` | 服务器提示: ${bannerText}` : '';
      reject(new Error(`${baseMsg}${extraBanner}`));
    };

    const timer = setTimeout(() => {
      finishError(new Error(`连接或执行超时 (${OVERALL_TIMEOUT_MS}ms)`));
    }, OVERALL_TIMEOUT_MS);

    conn.on('banner', message => {
      const cleaned = String(message || '').trim().replace(/\s+/g, ' ');
      if (cleaned) {
        bannerText = cleaned;
      }
    });

    conn.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
      if (!prompts || prompts.length === 0) {
        finish([]);
        return;
      }

      const promptTexts = prompts.map(p => String(p.prompt || '').trim());
      const hasOtpPrompt = promptTexts.some(text => /verification|code|otp|token|2fa|authenticator/i.test(text));
      if (hasOtpPrompt) {
        authHint = `服务器要求二次验证 (${promptTexts.join(' / ')})，请改用 SSH 私钥 (privateKey) 登录`;
        finish([]);
        conn.end();
        return;
      }

      if (account.password === undefined || account.password === null || account.password === '') {
        authHint = '服务器要求输入密码，但账号配置中未提供 password';
        finish([]);
        conn.end();
        return;
      }

      if (passwordAttempts >= 1) {
        authHint = '密码认证被拒绝，请检查账号、密码、panelnum 或账号状态';
        finish([]);
        conn.end();
        return;
      }

      passwordAttempts += 1;
      finish(prompts.map(() => String(account.password)));
    });

    conn.on('ready', () => {
      const runCheck = usePty => {
        const execCallback = (err, stream) => {
          if (err) {
            if (usePty) {
              runCheck(false);
              return;
            }
            finishError(new Error(`SSH 命令执行失败: ${err.message}`));
            return;
          }

          let stdout = '';
          let stderr = '';

          stream.on('data', chunk => {
            stdout += chunk.toString('utf-8');
          });

          stream.stderr.on('data', chunk => {
            stderr += chunk.toString('utf-8');
          });

          stream.on('close', code => {
            const out = stdout.trim();
            const errOut = stderr.trim();
            if (code === 0) {
              finishSuccess({ host, port, output: out });
            } else {
              finishError(new Error(`远程命令退出码 ${code}${errOut ? `: ${errOut}` : ''}`));
            }
          });
        };

        if (usePty) {
          conn.exec('whoami', { pty: true }, execCallback);
        } else {
          conn.exec('whoami', execCallback);
        }
      };

      runCheck(true);
    });

    conn.on('error', err => {
      finishError(err);
    });

    conn.on('close', () => {
      if (!settled) {
        finishError(new Error('SSH 连接在完成前已关闭'));
      }
    });

    const connectConfig = {
      host,
      port,
      username,
      tryKeyboard: true,
      readyTimeout: CONNECT_TIMEOUT_MS
    };

    if (account.privateKey) {
      connectConfig.privateKey = account.privateKey;
      if (account.passphrase) {
        connectConfig.passphrase = String(account.passphrase);
      }
    }

    if (account.password !== undefined && account.password !== null && account.password !== '') {
      connectConfig.password = String(account.password);
    }

    conn.connect(connectConfig);
  });
}

async function sendTelegramNotification(messageHtml) {
  const token = process.env.TG_BOT_TOKEN?.trim();
  const chatId = process.env.TG_CHAT_ID?.trim();

  if (!token || !chatId) {
    console.log('未配置 TG_BOT_TOKEN 或 TG_CHAT_ID，跳过 Telegram 通知。');
    return;
  }

  const apiBase = (process.env.TG_API_BASE?.trim() || 'https://api.telegram.org').replace(/\/+$/, '');
  const endpoint = `${apiBase}/bot${token}/sendMessage`;
  const text = messageHtml.length > TELEGRAM_MAX_LENGTH
    ? `${messageHtml.slice(0, TELEGRAM_MAX_LENGTH - 20)}\n...（内容过长已截断）`
    : messageHtml;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });

    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) {
      const reason = body?.description || `HTTP ${response.status}`;
      console.error(`Telegram 通知发送失败: ${reason}`);
      return;
    }

    console.log('Telegram 通知发送成功！');
  } catch (error) {
    console.error(`Telegram 通知发送异常: ${error.message}`);
  }
}

function buildTelegramReport(results, successCount, failCount) {
  const total = results.length;
  const header = failCount === 0
    ? `✅ <b>Serv00 自动登录成功（${successCount}/${total}）</b>`
    : `❌ <b>Serv00 自动登录异常（成功 ${successCount} / 失败 ${failCount}）</b>`;

  const lines = [
    header,
    `时间（北京）：<code>${escapeHtml(getBeijingTimeString())}</code>`,
    ''
  ];

  results.forEach((item, index) => {
    const icon = item.ok ? '✅' : '❌';
    const base = `${index + 1}. ${icon} <b>${escapeHtml(item.username)}</b> (<code>${escapeHtml(item.host)}</code>)`;
    if (item.ok) {
      lines.push(base);
    } else {
      lines.push(`${base}\n   ↳ ${escapeHtml(item.error)}`);
    }
  });

  return lines.join('\n');
}

(async () => {
  let accounts;
  try {
    accounts = getAccounts();
  } catch (error) {
    console.error(`读取账号配置失败: ${error.message}`);
    await sendTelegramNotification(
      `❌ <b>Serv00 自动登录失败</b>\n时间（北京）：<code>${escapeHtml(getBeijingTimeString())}</code>\n原因：读取账号配置失败（${escapeHtml(error.message)}）`
    );
    process.exitCode = 1;
    return;
  }

  let successCount = 0;
  let failCount = 0;
  const results = [];

  for (let i = 0; i < accounts.length; i += 1) {
    const account = accounts[i];
    const username = account?.username || `#${i + 1}`;
    let hostLabel = '';
    try {
      hostLabel = resolveHost(account);
    } catch {
      hostLabel = `panel${account?.panelnum ?? '?'}`;
    }

    try {
      const result = await loginViaSSH(account);
      const now = new Date();
      const nowUtc = formatToISO(now);
      const nowBeijing = getBeijingTimeString(now);
      console.log(
        `账号 ${username} (${result.host}:${result.port}) 于北京时间 ${nowBeijing}（UTC时间 ${nowUtc}）SSH 登录成功` +
        `${result.output ? ` [whoami: ${result.output}]` : ''}！`
      );
      successCount += 1;
      results.push({ ok: true, username, host: result.host });
    } catch (error) {
      console.error(`账号 ${username} (${hostLabel}) SSH 登录失败: ${error.message}`);
      failCount += 1;
      results.push({ ok: false, username, host: hostLabel, error: error.message });
    }

    if (i < accounts.length - 1) {
      const delay = Math.floor(Math.random() * 4000) + 1000;
      await delayTime(delay);
    }
  }

  console.log(`所有账号处理完成！成功: ${successCount}，失败: ${failCount}`);

  await sendTelegramNotification(buildTelegramReport(results, successCount, failCount));

  if (failCount > 0) {
    process.exitCode = 1;
  }
})();
