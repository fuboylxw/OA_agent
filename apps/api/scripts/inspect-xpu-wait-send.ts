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

async function collectPage(page: any) {
  return page.evaluate(() => {
    const titleLinks = Array.from(document.querySelectorAll('a.color_black'))
      .map((element) => (element.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const pageInput = document.querySelector('input[id$="_page_number"]') as HTMLInputElement | null;
    const goButton = document.querySelector('.common_over_page_go') as HTMLAnchorElement | null;
    const goOnclick = goButton?.getAttribute('onclick') || '';
    const pageInputId = pageInput?.id || null;
    const gridIdMatch = pageInputId?.match(/^(.*)_page_number$/);
    const onclickGridMatch = goOnclick.match(/grid_go_click(.+)\(\)/);
    const gridToken = onclickGridMatch?.[1] || gridIdMatch?.[1] || null;
    const currentPage = pageInput?.value || null;
    const pagerText = (document.querySelector('.pDiv')?.textContent || '').replace(/\s+/g, ' ').trim();

    const rows = Array.from(document.querySelectorAll('tr'))
      .map((row) => Array.from(row.querySelectorAll('td,th'))
        .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean))
      .filter((cells) => cells.length > 0)
      .slice(0, 80);

    const clickable = Array.from(document.querySelectorAll('a,button,div'))
      .map((element) => ({
        tag: element.tagName,
        text: (element.textContent || '').replace(/\s+/g, ' ').trim(),
        onclick: element.getAttribute('onclick'),
        href: element.getAttribute('href'),
        cls: element.getAttribute('class'),
      }))
      .filter((item) => item.text)
      .filter((item) => /下一页|上一页|GO|共\d+页|\b\d+\b/.test(item.text) || /gotoPage|nextPage|prevPage|jumpPage/i.test(item.onclick || ''))
      .slice(0, 120);

    const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    return {
      title: document.title,
      bodyPreview: bodyText.slice(0, 3000),
      titles: titleLinks,
      rows,
      clickable,
      pager: {
        currentPage,
        pageInputId,
        gridToken,
        pagerText,
        goOnclick,
      },
      pagerInputs: Array.from(document.querySelectorAll('input'))
        .map((input) => ({
          type: input.getAttribute('type'),
          id: input.getAttribute('id'),
          name: input.getAttribute('name'),
          value: input.getAttribute('value'),
          cls: input.getAttribute('class'),
        }))
        .filter((item) => /page|go|jump|goto/i.test(`${item.id || ''} ${item.name || ''} ${item.cls || ''}`) || item.type === 'text'),
    };
  });
}

async function gotoPageNumber(page: any, targetPage: number, pageInputId: string | null, gridToken: string | null) {
  if (!pageInputId) {
    return false;
  }

  const previousBody = await page.evaluate(
    () => (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 4000),
  );

  const responsePromise = page.waitForResponse((response: any) => {
    const url = response.url();
    return /collaboration\.do|moreWaitSendData|listWaitSend/i.test(url);
  }, { timeout: 10000 }).catch(() => null);

  const clicked = await page.evaluate(({ targetPage: nextPage, pageInputId: nextPageInputId, gridToken: nextGridToken }) => {
    const input = document.getElementById(nextPageInputId) as HTMLInputElement | null;
    if (!input) {
      return false;
    }

    input.value = String(nextPage);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    const functionName = nextGridToken ? `grid_go_click${nextGridToken}` : null;
    const maybeFunction = functionName ? (window as any)[functionName] : null;
    if (typeof maybeFunction === 'function') {
      maybeFunction();
      return true;
    }

    const goButton = document.querySelector('.common_over_page_go') as HTMLElement | null;
    if (goButton) {
      goButton.click();
      return true;
    }

    return false;
  }, {
    targetPage,
    pageInputId,
    gridToken,
  });

  if (!clicked) {
    return false;
  }

  await responsePromise;

  await page.waitForFunction(
    ({ expectedPage, nextPageInputId, previousBodyPreview }) => {
      const input = document.getElementById(nextPageInputId) as HTMLInputElement | null;
      const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
      const pagerText = (document.querySelector('.pDiv')?.textContent || '').replace(/\s+/g, ' ').trim();
      const titleCount = document.querySelectorAll('a.color_black').length;
      const processing = /Processing, please wait/i.test(pagerText);
      return bodyText !== previousBodyPreview && !processing && (titleCount > 0 || input?.value === String(expectedPage));
    },
    {
      expectedPage: targetPage,
      nextPageInputId: pageInputId,
      previousBodyPreview: previousBody,
    },
    { timeout: 15000 },
  ).catch(() => null);

  await page.waitForTimeout(5000);
  return true;
}

async function main() {
  loadRootEnv();
  const account = getArg('--account', 'cloudcam');
  const pageCount = Math.max(1, Number(getArg('--pages', '3')) || 3);
  const cookies = await requestLoginCookie(String(account));
  if (cookies.length === 0) {
    throw new Error('No cookies returned from whitelist login');
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies(cookies.map(parseSetCookie));
    const page = await context.newPage();
    let oaInfo: any = null;

    page.on('response', async (response) => {
      if (!response.url().includes('/gate/lobby/api/oa/info')) {
        return;
      }
      try {
        oaInfo = await response.json();
      } catch {
        oaInfo = null;
      }
    });

    await page.goto('https://sz.xpu.edu.cn/#/home?component=thirdScreen', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(15000);

    if (oaInfo?.status !== 'success') {
      throw new Error(`Failed to capture OA info response: ${JSON.stringify(oaInfo)}`);
    }

    const baseSso = new URL(String(oaInfo.data?.coordinateUrl || oaInfo.data?.workUrl || ''));
    baseSso.searchParams.set('tourl', '/seeyon/collaboration/collaboration.do?method=listWaitSend');

    await page.goto(baseSso.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(8000);

    const pages: Array<Record<string, any>> = [];
    for (let index = 0; index < pageCount; index += 1) {
      const snapshot = await collectPage(page);
      pages.push({
        pageIndex: index + 1,
        url: page.url(),
        ...snapshot,
      });

      if (index === pageCount - 1) {
        break;
      }

      const nextPage = index + 2;
      const moved = await gotoPageNumber(
        page,
        nextPage,
        snapshot.pager?.pageInputId || null,
        snapshot.pager?.gridToken || null,
      );
      if (!moved) {
        break;
      }
    }

    const outputDir = path.resolve(process.cwd(), '../../.logs/xpu-inspect');
    fs.mkdirSync(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, `inspect-xpu-wait-send-${Date.now()}.json`);
    fs.writeFileSync(outputPath, JSON.stringify({
      account,
      pageCountRequested: pageCount,
      pages,
    }, null, 2));

    console.log(JSON.stringify({
      outputPath,
      pageCountCaptured: pages.length,
      firstPagePreview: pages[0]?.bodyPreview || '',
    }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
