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
  const candidatePaths = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
  ];
  for (const envPath of candidatePaths) {
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const separatorIndex = line.indexOf('=');
      if (separatorIndex <= 0) continue;
      const key = line.slice(0, separatorIndex).trim();
      if (process.env[key] !== undefined) continue;
      let value = line.slice(separatorIndex + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

function extractSm2PrivateKeyHex(rawKey: string) {
  const exported = Buffer.from(rawKey.trim(), 'base64').toString('hex');
  const match = exported.match(/0201010420([0-9a-f]{64})/i);
  if (!match) throw new Error('Unable to extract SM2 private scalar from AUTH_OAUTH2_PRIVATE_KEY');
  return match[1];
}

function buildSignedPayload(account: string) {
  const clientId = String(process.env.AUTH_OAUTH2_CLIENT_ID || '').trim();
  const privateKey = String(process.env.AUTH_OAUTH2_PRIVATE_KEY || '').trim();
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
  payload.sign = sm2.doSignature(signSource, extractSm2PrivateKeyHex(privateKey), { der: true, hash: true });
  return payload;
}

async function requestLoginCookie(account: string) {
  const payload = buildSignedPayload(account);
  const pathWithQuery = `/auth2/api/v1/login?${new URLSearchParams(payload).toString()}`;
  return new Promise<string[]>((resolve, reject) => {
    const request = https.request({ hostname: 'sz.xpu.edu.cn', port: 443, method: 'GET', path: pathWithQuery }, (response) => {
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
    if (key === 'path' && value) cookie.path = value;
    if (key === 'secure') cookie.secure = true;
    if (key === 'httponly') cookie.httpOnly = true;
  }
  return cookie;
}

async function captureSsoUrl(page: any, portalUrl: string) {
  const bridgePromise = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for oa/info response')), 30000);
    page.on('response', async (response: any) => {
      try {
        if (!response.url().includes('/gate/lobby/api/oa/info')) return;
        const payload = await response.json();
        const source = String(payload?.data?.coordinateUrl || payload?.data?.workUrl || '').trim();
        if (!source) throw new Error('oa/info did not return coordinateUrl/workUrl');
        clearTimeout(timeout);
        resolve(source);
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
  });
  await page.goto(portalUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return bridgePromise;
}

async function waitForCap4Frame(page: any, timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeoutMs) {
    const frame = page.frames().find((item: any) =>
      item.url().includes('/common/cap4/template/display/pc/form/dist/index.html'));
    if (frame) return frame;
    await page.waitForTimeout(300);
  }
  return null;
}

async function main() {
  loadRootEnv();
  const cookieHeaders = await requestLoginCookie('cloudcam');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies(cookieHeaders.map(parseSetCookie));
    const page = await context.newPage();
    const ssoUrl = await captureSsoUrl(page, 'https://sz.xpu.edu.cn/#/home?component=thirdScreen');
    const bridgedUrl = new URL(ssoUrl);
    bridgedUrl.searchParams.set('tourl', '/seeyon/collaboration/collaboration.do?method=newColl&from=templateNewColl&templateId=9155715239054624993&showTab=true');
    await page.goto(bridgedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
    await page.waitForTimeout(5000);
    const frame = await waitForCap4Frame(page);
    if (!frame) throw new Error('CAP4 frame not found');

    const result = await frame.evaluate(String.raw`(() => {
      const normalize = (value: string | null | undefined) => String(value || '').replace(/\s+/g, ' ').trim();
      const textOf = (node: any) => normalize(node?.textContent);
      const compact = (value: string | null | undefined) => normalize(value)
        .toLowerCase()
        .replace(/[:：*＊()（）]/g, '')
        .replace(/请勾选|请选择|请填写/g, '')
        .replace(/日期|时间/g, '');
      const isElementNode = (node: any) => Boolean(node) && typeof node === 'object' && Number(node.nodeType) === 1 && typeof node.tagName === 'string';
      const tagNameOf = (node: any) => isElementNode(node) ? String(node.tagName || '').toLowerCase() : '';
      const classTokensOf = (node: any) => {
        if (!isElementNode(node)) return [] as string[];
        const className = typeof node.className === 'string' ? node.className : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');
        return String(className || '').split(/\s+/g).map((token) => token.trim().toLowerCase()).filter(Boolean);
      };
      const isVisible = (node: any) => {
        if (!isElementNode(node)) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const hintSet: string[] = Array.from(new Set((anchors || []).map((value: string) => compact(value)).filter(Boolean)));
      const desiredSet: string[] = Array.from(new Set((values || []).map((value: string) => compact(value)).filter(Boolean)));
      const matchesHint = (text: string | null | undefined) => {
        const value = compact(text);
        return Boolean(value) && hintSet.some((hint: string) => value.includes(hint) || hint.includes(value));
      };
      const matchesDesired = (text: string | null | undefined, desired: string) => {
        const value = compact(text);
        return Boolean(value) && (value === desired || value.includes(desired) || desired.includes(value));
      };
      const cssEscape = (value: string) => value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
      const cssPath = (node: any) => {
        if (!isElementNode(node)) return undefined;
        if (node.id) return `#${cssEscape(node.id)}`;
        const parts: string[] = [];
        let current: Element | null = node;
        while (current && parts.length < 6) {
          let selector = current.tagName.toLowerCase();
          const safeClasses = classTokensOf(current).filter((token) => /^[a-z0-9_-]+$/i.test(token)).slice(0, 2);
          if (safeClasses.length > 0) {
            selector += '.' + safeClasses.map((token) => cssEscape(token)).join('.');
          } else if (current.parentElement) {
            const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current!.tagName);
            selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
          parts.unshift(selector);
          current = current.parentElement;
        }
        return parts.join(' > ');
      };
      const isPseudoInteractive = (node: any) => {
        if (!isElementNode(node)) return false;
        const tag = tagNameOf(node);
        const role = String(node.getAttribute?.('role') || '').toLowerCase();
        const type = tag === 'input' ? String(node.getAttribute?.('type') || (node as any).type || '').toLowerCase() : '';
        if (tag === 'input' && ['checkbox', 'radio'].includes(type)) return true;
        if (['button', 'label', 'a'].includes(tag)) return true;
        if (['checkbox', 'radio', 'button', 'option'].includes(role)) return true;
        if (String(node.getAttribute?.('aria-checked') || '').trim()) return true;
        const classes = classTokensOf(node);
        return classes.some((token) => token.includes('checkbox') || token.includes('radio') || token.includes('option') || token.includes('picker') || token.includes('upload') || token.includes('attach') || token.includes('select'));
      };
      const findNestedChoiceControl = (node: any) => {
        if (!isElementNode(node)) return null;
        return node.querySelector?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"], .field-content, .field-content-wrapper, label, button, [class*="checkbox"], [class*="radio"], [class*="option"]');
      };
      const resolveChoiceControl = (node: any) => {
        if (!isElementNode(node)) return null;
        let current: any = node;
        let depth = 0;
        while (current && depth < 5) {
          if (isPseudoInteractive(current)) {
            const nested = findNestedChoiceControl(current);
            return isElementNode(nested) && isVisible(nested) ? nested : current;
          }
          current = current.parentElement;
          depth += 1;
        }
        const direct = findNestedChoiceControl(node);
        return isElementNode(direct) ? direct : null;
      };
      const pushRoot = (bucket: any[], node: any) => {
        if (!isElementNode(node) || bucket.includes(node)) return;
        bucket.push(node);
      };
      const buildSearchRoots = (anchor: any) => {
        const roots: any[] = [];
        pushRoot(roots, anchor.closest?.('tr'));
        const row = anchor.closest?.('tr');
        if (row?.nextElementSibling) pushRoot(roots, row.nextElementSibling);
        if (row?.previousElementSibling) pushRoot(roots, row.previousElementSibling);
        pushRoot(roots, anchor.closest?.('table'));
        pushRoot(roots, anchor.parentElement);
        pushRoot(roots, anchor.nextElementSibling);
        pushRoot(roots, anchor.previousElementSibling);
        pushRoot(roots, anchor.closest?.('form, section, .form-group, .field, .item, .row, td, th, li, dd, dt'));
        pushRoot(roots, document.body);
        return roots.filter((node) => isVisible(node));
      };
      const anchorNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd, section'))
        .filter((node) => isVisible(node))
        .filter((node) => {
          const text = textOf(node);
          return text && text.length <= 240 && matchesHint(text);
        }) as Element[];
      const details: any[] = [];
      for (const anchor of anchorNodes.slice(0, 20)) {
        const roots = buildSearchRoots(anchor);
        const selectors: any[] = [];
        let allMatched = true;
        for (const desired of desiredSet) {
          let matchedSelector: any = null;
          for (const root of roots) {
            const candidates = [root, ...Array.from(root.querySelectorAll?.('label, span, div, td, th, section, li, button, a, input') || [])]
              .filter((node: any) => isVisible(node))
              .map((node: any) => ({ node, text: textOf(node) }))
              .filter((entry: any) => matchesDesired(entry.text, desired))
              .sort((left: any, right: any) => left.text.length - right.text.length);
            for (const entry of candidates) {
              const resolved = resolveChoiceControl(entry.node);
              const selector = cssPath(resolved || entry.node);
              if (selector) {
                matchedSelector = {
                  desired,
                  candidateTag: entry.node.tagName,
                  candidateText: entry.text,
                  resolvedTag: resolved?.tagName || null,
                  resolvedClass: resolved?.getAttribute?.('class') || null,
                  selector,
                };
                break;
              }
            }
            if (matchedSelector) break;
          }
          if (!matchedSelector) {
            allMatched = false;
            break;
          }
          selectors.push(matchedSelector);
        }
        details.push({
          anchorTag: anchor.tagName,
          anchorText: textOf(anchor),
          allMatched,
          selectors,
        });
      }
      return {
        anchorCount: anchorNodes.length,
        details,
      };
    }, {
      anchors: ['用印类型'],
      values: ['党委公章', '学校公章'],
    });

    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
