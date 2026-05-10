import path from 'node:path';
import fs from 'node:fs';
import https from 'node:https';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { sm2 } from 'sm-crypto';

type BrowserCookie = {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
};

const ANALYZE_PAGE_SCRIPT = String.raw`
(() => {
  const visibleText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const forms = Array.from(document.querySelectorAll('form')).map((form, index) => ({
    id: form.id || 'form-' + (index + 1),
    action: form.getAttribute('action') || '',
    method: form.getAttribute('method') || '',
  }));

  const hiddenInputs = Array.from(document.querySelectorAll('input[type="hidden"], input[type="text"], textarea, select'))
    .map((node) => {
      const element = node;
      const tag = element.tagName.toLowerCase();
      const type = tag === 'input' ? ((element.type || element.getAttribute('type') || 'text')) : tag;
      const name = element.getAttribute('name') || '';
      const id = element.getAttribute('id') || '';
      const value = 'value' in element ? String(element.value || '') : '';
      const label = visibleText(
        (element.closest('label') && element.closest('label').textContent)
        || (element.parentElement && element.parentElement.querySelector('label') && element.parentElement.querySelector('label').textContent)
        || '',
      );
      return { tag, type, name, id, label, value };
    })
    .filter((item) => item.name || item.id)
    .slice(0, 200);

  const globals = Object.keys(window)
    .filter((key) => /(csrf|token|workflow|summary|form|content|coll|affair|appName|process)/i.test(key))
    .slice(0, 100);

  const bodyPreview = visibleText(document.body && document.body.innerText ? document.body.innerText : '').slice(0, 3000);
  return {
    title: document.title,
    url: window.location.href,
    forms,
    hiddenInputs,
    globals,
    bodyPreview,
  };
})()
`;

const ANALYZE_FRAME_SCRIPT = String.raw`
(() => {
  const visibleText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const forms = Array.from(document.querySelectorAll('form')).map((form, index) => ({
    id: form.id || 'form-' + (index + 1),
    action: form.getAttribute('action') || '',
    method: form.getAttribute('method') || '',
  }));

  const inputs = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
    .map((node) => {
      const element = node;
      const tag = element.tagName.toLowerCase();
      const type = tag === 'input' ? ((element.type || element.getAttribute('type') || 'text')) : tag;
      const name = element.getAttribute('name') || '';
      const id = element.getAttribute('id') || '';
      const value = 'value' in element ? String(element.value || '') : visibleText(element.textContent || '');
      const label = visibleText(
        (element.closest('label') && element.closest('label').textContent)
        || (id && document.querySelector('label[for="' + id + '"]') && document.querySelector('label[for="' + id + '"]').textContent)
        || (element.closest('tr, td, th, section, div') && element.closest('tr, td, th, section, div').textContent)
        || '',
      ).slice(0, 200);
      const row = element.closest('tr');
      const cell = element.closest('td, th');
      return {
        tag,
        type,
        name,
        id,
        value,
        label,
        rowText: visibleText(row && row.textContent ? row.textContent : '').slice(0, 240),
        cellText: visibleText(cell && cell.textContent ? cell.textContent : '').slice(0, 180),
        html: visibleText(element.outerHTML || '').slice(0, 800),
      };
    })
    .slice(0, 300);

  const keywordMatches = Array.from(document.querySelectorAll('body *'))
    .map((node) => {
      const text = visibleText(node.textContent);
      if (!text) {
        return null;
      }
      const hit = ['请假事由', '开始日期', '结束日期', '外出地点', '外出通讯方式'].find((keyword) => text.includes(keyword));
      if (!hit) {
        return null;
      }
      const row = node.closest('tr');
      const cell = node.closest('td, th');
      return {
        keyword: hit,
        tag: node.tagName.toLowerCase(),
        id: node.id || '',
        className: node.className || '',
        text: text.slice(0, 240),
        rowText: visibleText(row && row.textContent ? row.textContent : '').slice(0, 240),
        cellText: visibleText(cell && cell.textContent ? cell.textContent : '').slice(0, 180),
        html: visibleText(node.outerHTML || '').slice(0, 800),
      };
    })
    .filter(Boolean)
    .slice(0, 80);

  const globals = Object.keys(window)
    .filter((key) => /(csrf|token|form|field|record|data|master|detail|table|subtable|save|submit)/i.test(key))
    .slice(0, 100);

  return {
    title: document.title,
    url: window.location.href,
    forms,
    inputs,
    globals,
    keywordMatches,
    bodyPreview: visibleText(document.body && document.body.innerText ? document.body.innerText : '').slice(0, 2000),
  };
})()
`;

function loadRootEnv() {
  const scriptDir = typeof __dirname === 'string'
    ? __dirname
    : path.dirname(process.argv[1] ? path.resolve(process.argv[1]) : process.cwd());
  const candidatePaths = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(scriptDir, '../../../.env'),
  ];

  for (const envPath of candidatePaths) {
    if (!fs.existsSync(envPath)) {
      continue;
    }

    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }

      const separatorIndex = line.indexOf('=');
      if (separatorIndex <= 0) {
        continue;
      }

      const key = line.slice(0, separatorIndex).trim();
      if (process.env[key] !== undefined) {
        continue;
      }

      let value = line.slice(separatorIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith('\'') && value.endsWith('\''))
      ) {
        value = value.slice(1, -1);
      }

      process.env[key] = value;
    }
  }
}

function getArg(name: string, fallback?: string) {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) {
    return process.argv[index + 1];
  }
  return fallback;
}

function extractSm2PrivateKeyHex(rawKey: string) {
  const exported = Buffer.from(rawKey.trim(), 'base64').toString('hex');
  const match = exported.match(/0201010420([0-9a-f]{64})/i);
  if (!match) {
    throw new Error('Unable to extract SM2 private scalar from AUTH_OAUTH2_PRIVATE_KEY');
  }
  return match[1];
}

function buildSignedPayload(account: string) {
  const clientId = String(process.env.AUTH_OAUTH2_CLIENT_ID || '').trim();
  const privateKey = String(process.env.AUTH_OAUTH2_PRIVATE_KEY || '').trim();
  if (!clientId) {
    throw new Error('Missing AUTH_OAUTH2_CLIENT_ID');
  }
  if (!privateKey) {
    throw new Error('Missing AUTH_OAUTH2_PRIVATE_KEY');
  }

  const payload: Record<string, string> = {
    clientId,
    account,
    timestamp: String(Date.now()),
    nonceStr: crypto.randomBytes(10).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 10),
  };
  const signSource = Object.entries(payload)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  payload.sign = sm2.doSignature(signSource, extractSm2PrivateKeyHex(privateKey), {
    der: true,
    hash: true,
  });
  return payload;
}

async function requestLoginCookie(account: string) {
  const payload = buildSignedPayload(account);
  const pathWithQuery = `/auth2/api/v1/login?${new URLSearchParams(payload).toString()}`;

  return new Promise<string[]>((resolve, reject) => {
    const request = https.request({
      hostname: 'sz.xpu.edu.cn',
      port: 443,
      method: 'GET',
      path: pathWithQuery,
    }, (response) => {
      response.resume();
      response.on('end', () => {
        resolve(Array.isArray(response.headers['set-cookie'])
          ? response.headers['set-cookie'].map(String)
          : response.headers['set-cookie']
            ? [String(response.headers['set-cookie'])]
            : []);
      });
    });

    request.on('error', reject);
    request.end();
  });
}

function parseSetCookie(header: string): BrowserCookie {
  const parts = header.split(';').map((part) => part.trim()).filter(Boolean);
  const [nameValue, ...attributes] = parts;
  const separatorIndex = nameValue.indexOf('=');
  const cookie: BrowserCookie = {
    name: nameValue.slice(0, separatorIndex),
    value: nameValue.slice(separatorIndex + 1),
    path: '/',
    url: 'https://sz.xpu.edu.cn',
  };

  for (const attribute of attributes) {
    const [rawKey, ...rest] = attribute.split('=');
    const key = rawKey.toLowerCase();
    const value = rest.join('=');
    if (key === 'domain' && value) {
      delete cookie.url;
      cookie.domain = value;
    }
    if (key === 'path' && value) {
      cookie.path = value;
    }
    if (key === 'secure') {
      cookie.secure = true;
    }
    if (key === 'httponly') {
      cookie.httpOnly = true;
    }
  }

  return cookie;
}

async function captureSsoUrl(page: any, portalUrl: string) {
  const bridgePromise = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for oa/info response')), 30000);
    page.on('response', async (response: any) => {
      try {
        if (!response.url().includes('/gate/lobby/api/oa/info')) {
          return;
        }
        const payload = await response.json();
        const source = String(payload?.data?.coordinateUrl || payload?.data?.workUrl || '').trim();
        if (!source) {
          throw new Error('oa/info did not return coordinateUrl/workUrl');
        }
        clearTimeout(timeout);
        resolve(source);
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
  });

  await page.goto(portalUrl, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  return bridgePromise;
}

function tryParseJson(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function main() {
  loadRootEnv();
  const account = getArg('--account', 'cloudcam');
  const portalUrl = getArg('--portal-url', 'https://sz.xpu.edu.cn/#/home?component=thirdScreen');
  const targetTourl = getArg(
    '--tourl',
    '/seeyon/collaboration/collaboration.do?method=newColl&from=templateNewColl&templateId=-4191060420802230640&showTab=true',
  );
  const cookies = await requestLoginCookie(String(account));
  if (cookies.length === 0) {
    throw new Error('No cookies returned from whitelist login');
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies(cookies.map(parseSetCookie));
    const page = await context.newPage();
    const captures: Array<{ method: string; url: string; status?: number; postData?: any; response?: any }> = [];

    page.on('request', (request) => {
      const url = request.url();
      if (!/oa2023|seeyon/i.test(url)) {
        return;
      }
      captures.push({
        method: request.method(),
        url,
        postData: request.postData() ? tryParseJson(request.postData() as string) : undefined,
      });
    });

    page.on('response', async (response) => {
      const url = response.url();
      if (!/oa2023|seeyon/i.test(url)) {
        return;
      }
      const target = captures.find((item) => item.url === url && item.status === undefined);
      if (!target) {
        return;
      }
      target.status = response.status();
      try {
        const contentType = response.headers()['content-type'] || '';
        if (contentType.includes('application/json') || contentType.includes('text/json')) {
          target.response = await response.json();
        } else if (contentType.includes('text')) {
          target.response = (await response.text()).slice(0, 1000);
        }
      } catch {
        target.response = undefined;
      }
    });

    const ssoSource = await captureSsoUrl(page, portalUrl);
    const ssoUrl = new URL(ssoSource);
    ssoUrl.searchParams.set('tourl', targetTourl);
    await page.goto(ssoUrl.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
    await page.waitForTimeout(3000);

    const frames = page.frames().map((frame) => ({
      name: frame.name(),
      url: frame.url(),
    }));

    const analysis = await page.evaluate(ANALYZE_PAGE_SCRIPT) as Record<string, any>;

    const frameAnalyses: Array<Record<string, any>> = [];
    for (const frame of page.frames()) {
      const frameUrl = frame.url();
      if (!/content\.do|form|cap4|seeyon/i.test(frameUrl)) {
        continue;
      }

      const frameAnalysis = await frame.evaluate(ANALYZE_FRAME_SCRIPT).catch((error: any) => ({
        url: frameUrl,
        error: error?.message || String(error),
      })) as Record<string, any>;

      frameAnalyses.push({
        name: frame.name(),
        frameUrl,
        ...frameAnalysis,
      });
    }

    const outputDir = path.resolve(process.cwd(), '.logs/xpu-inspect');
    fs.mkdirSync(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, `xpu-leave-form-analysis-${Date.now()}.json`);
    fs.writeFileSync(outputPath, JSON.stringify({
      account,
      portalUrl,
      targetTourl,
      resolvedSsoUrl: ssoUrl.toString(),
      frames,
      analysis,
      frameAnalyses,
      captures: captures.filter((item) => /collaboration|summary|form|content|ajax|rest|seeyon/i.test(item.url)),
    }, null, 2));

    console.log(JSON.stringify({
      outputPath,
      frames,
      ...analysis,
      frameAnalysisCount: frameAnalyses.length,
      captureCount: captures.length,
    }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
