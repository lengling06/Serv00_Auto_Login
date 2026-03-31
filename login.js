const fs = require('fs');
const puppeteer = require('puppeteer');

function formatToISO(date) {
  return date.toISOString().replace('T', ' ').replace('Z', '').replace(/\.\d{3}Z/, '');
}

async function delayTime(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getAccounts() {
  const accountsJson = process.env.ACCOUNTS_JSON?.trim() || fs.readFileSync('accounts.json', 'utf-8');
  return JSON.parse(accountsJson);
}

function getDebugPrefix(username) {
  return `debug-${String(username).replace(/[^\w.-]+/g, '_')}`;
}

async function saveDebugArtifacts(page, username) {
  const prefix = getDebugPrefix(username);

  try {
    fs.writeFileSync(`${prefix}.html`, await page.content(), 'utf-8');
  } catch (error) {
    console.error(`保存 ${username} 的调试 HTML 失败: ${error.message}`);
  }

  try {
    await page.screenshot({ path: `${prefix}.png`, fullPage: true });
  } catch (error) {
    console.error(`保存 ${username} 的调试截图失败: ${error.message}`);
  }
}

(async () => {
  const accounts = getAccounts();
  const primarySubmitSelector = 'form[data-login-form] button[type="submit"]';
  const fallbackSubmitSelector = 'form[action="/login/"] button[type="submit"]';

  for (const account of accounts) {
    const { username, password, panelnum } = account;

    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const url = `https://panel${panelnum}.serv00.com/login/?next=/`;

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#id_username', { visible: true });
      await page.waitForSelector('#id_password', { visible: true });

      await page.$eval('#id_username', input => { input.value = ''; });
      await page.$eval('#id_password', input => { input.value = ''; });
      await page.type('#id_username', username);
      await page.type('#id_password', password);

      let loginButton = await page.$(primarySubmitSelector);
      if (!loginButton) {
        loginButton = await page.$(fallbackSubmitSelector);
      }
      if (!loginButton) {
        throw new Error(`无法找到登录按钮，当前 URL: ${page.url()}`);
      }

      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null),
        loginButton.click()
      ]);
      await delayTime(1000);

      const loginState = await page.evaluate(() => {
        const errorText = Array
          .from(document.querySelectorAll('.alert, .errorlist, .error, [role="alert"]'))
          .map(node => node.textContent.trim())
          .filter(Boolean)
          .join(' | ');

        return {
          hasLogoutLink: document.querySelector('a[href="/logout/"], a[href*="/logout"]') !== null,
          errorText,
          currentUrl: window.location.href
        };
      });

      if (loginState.hasLogoutLink) {
        const nowUtc = formatToISO(new Date());
        const nowBeijing = formatToISO(new Date(new Date().getTime() + 8 * 60 * 60 * 1000));
        console.log(`账号 ${username} 于北京时间 ${nowBeijing}（UTC时间 ${nowUtc}）登录成功！`);
      } else {
        await saveDebugArtifacts(page, username);
        console.error(`账号 ${username} 登录失败，请检查账号和密码。当前 URL: ${loginState.currentUrl}${loginState.errorText ? `，页面提示: ${loginState.errorText}` : ''}`);
      }
    } catch (error) {
      await saveDebugArtifacts(page, username);
      console.error(`账号 ${username} 登录时出现错误: ${error.message}，当前 URL: ${page.url()}`);
    } finally {
      await page.close();
      await browser.close();

      const delay = Math.floor(Math.random() * 8000) + 1000;
      await delayTime(delay);
    }
  }

  console.log('所有账号登录完成！');
})();
