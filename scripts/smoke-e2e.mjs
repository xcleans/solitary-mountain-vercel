#!/usr/bin/env node
// 浮山发版前自动化冒烟防线：核心页面 / 边缘 D1 API / DOM 契约 / 可选 Playwright 双视口零报错校验
// 用法：
//   npm run smoke:e2e
//   SITE_URL=https://mountain.flowupx.io API_URL=https://api.flowupx.io node scripts/smoke-e2e.mjs --browser

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SITE_URL = (process.env.SITE_URL || 'https://mountain.flowupx.io').replace(/\/+$/, '');
const API_URL = (process.env.API_URL || 'https://api.flowupx.io').replace(/\/+$/, '');
const WANT_BROWSER = process.argv.includes('--browser');

let failed = 0;

function pass(msg) {
  console.log(`  ✓ ${msg}`);
}

function fail(msg) {
  failed += 1;
  console.error(`  ✗ ${msg}`);
}

async function checkLocalContract() {
  console.log('\n[1/3] Local HTML & Module Contract');
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const requiredIds = [
    'stage-container',
    'starlightDock',
    'starDrawer',
    'viewPresetBar',
    'relicSlipCard',
    'morningMailCard',
    'focusBreathBar',
    'genesisSkySketch',
    'genesisCancelBtn',
    'twinCopyLinkBtn',
    'twinInviteCardBtn'
  ];
  for (const id of requiredIds) {
    if (html.includes(`id="${id}"`)) pass(`index.html contains #${id}`);
    else fail(`index.html missing #${id}`);
  }
}

async function checkLiveEndpoints() {
  console.log(`\n[2/3] Live Endpoints (${SITE_URL} & ${API_URL})`);
  try {
    const hRes = await fetch(`${API_URL}/api/health`);
    const health = await hRes.json();
    if (hRes.ok && health?.ok && health.wilderness >= 100 && health.robots >= 100) {
      pass(`API /api/health OK (${health.backend || health.service}, wilderness=${health.wilderness}, robots=${health.robots})`);
    } else {
      fail(`API /api/health unexpected payload: ${JSON.stringify(health)}`);
    }
  } catch (err) {
    fail(`API /api/health unreachable: ${err.message}`);
  }

  try {
    const gRes = await fetch(`${API_URL}/api/galaxy/overview?limit=8`);
    const galaxy = await gRes.json();
    if (gRes.ok && galaxy?.ok && Array.isArray(galaxy.planets) && galaxy.planets.length >= 4) {
      pass(`API /api/galaxy/overview OK (${galaxy.planets.length} planets, source=${galaxy.source})`);
    } else {
      fail(`API /api/galaxy/overview invalid response`);
    }
  } catch (err) {
    fail(`API /api/galaxy/overview unreachable: ${err.message}`);
  }

  try {
    const sRes = await fetch(`${SITE_URL}/`);
    const html = await sRes.text();
    if (sRes.ok && html.includes('id="starlightDock"') && html.includes('id="genesisSkySketch"')) {
      pass(`Site ${SITE_URL}/ HTTP ${sRes.status} with latest HUD & Phase 2/3 DOM`);
    } else {
      fail(`Site ${SITE_URL}/ HTTP ${sRes.status} missing expected DOM markers`);
    }
  } catch (err) {
    fail(`Site ${SITE_URL}/ unreachable: ${err.message}`);
  }
}

async function checkPlaywrightBrowser() {
  console.log('\n[3/3] Browser Visual & Zero-Error Guard');
  let pw;
  try {
    pw = await import('playwright');
  } catch {
    if (WANT_BROWSER) {
      fail('Playwright not installed (install with `npm i -D playwright` to enable --browser checks)');
    } else {
      console.log('  - Skipped real-browser check (pass --browser with playwright installed to run)');
    }
    return;
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [
      { name: 'Desktop 1280x800', width: 1280, height: 800 },
      { name: 'Mobile 390x844', width: 390, height: 844 }
    ]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(`${SITE_URL}/?gift=autumn_leaf&twin=SMOKE-2026`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(2600);

      const canvasBox = await page.locator('#stage-container canvas').first().boundingBox();
      if (canvasBox && canvasBox.width > 200 && canvasBox.height > 200) {
        pass(`${vp.name}: WebGL canvas rendered (${Math.round(canvasBox.width)}x${Math.round(canvasBox.height)})`);
      } else {
        fail(`${vp.name}: WebGL canvas missing or zero-sized`);
      }

      const cleanedUrl = page.url();
      if (!cleanedUrl.includes('gift=') && !cleanedUrl.includes('twin=')) {
        pass(`${vp.name}: deep-link query params auto-cleaned`);
      } else {
        fail(`${vp.name}: deep-link query params not cleaned (${cleanedUrl})`);
      }

      if (errors.length === 0) {
        pass(`${vp.name}: zero console/page errors`);
      } else {
        fail(`${vp.name}: ${errors.length} runtime error(s): ${errors[0]}`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

await checkLocalContract();
await checkLiveEndpoints();
await checkPlaywrightBrowser();

if (failed > 0) {
  console.error(`\nSmoke E2E failed with ${failed} issue(s).`);
  process.exit(1);
}
console.log('\nAll Smoke E2E checks passed.');
