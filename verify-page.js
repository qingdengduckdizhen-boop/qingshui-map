const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const results = {
    pageLoadStatus: 'unknown',
    domainBlocked: false,
    consoleErrors: [],
    amapLoaded: false,
    amapRequests: [],
    uiVisibility: {},
    searchModalWorks: false,
    stepsModalWorks: false,
    screenshotPath: null,
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: '/tmp/chrome-linux64/chrome',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
    });

    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        results.consoleErrors.push(msg.text());
      }
    });

    page.on('pageerror', (err) => {
      results.consoleErrors.push('PageError: ' + err.message);
    });

    const amapUrls = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('webapi.amap.com') || url.includes('restapi.amap.com')) {
        amapUrls.push(url);
      }
    });

    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('webapi.amap.com') || url.includes('restapi.amap.com')) {
        results.amapRequests.push({
          url: url,
          status: res.status(),
          ok: res.ok(),
        });
        if (res.ok()) {
          results.amapLoaded = true;
        }
      }
    });

    console.log('正在加载页面...');
    const response = await page.goto('http://localhost:8080/', {
      waitUntil: 'networkidle',
      timeout: 30000,
    });

    results.pageLoadStatus = response.ok() ? 'success' : 'failed: ' + response.status();

    await page.waitForTimeout(3000);

    console.log('检查域名拦截...');
    const domainBlock = await page.$('#domain-block');
    if (domainBlock) {
      const isHidden = await domainBlock.evaluate((el) => el.classList.contains('hidden'));
      results.domainBlocked = !isHidden;
    }

    console.log('检查 UI 元素可见性...');
    const uiElements = {
      topPanel: '#topPanel',
      speedGauge: '.speed-gauge',
      btnRefresh: '#btnRefresh',
      btnSearch: '#btnSearch',
      btnLayer: '#btnLayer',
      progressFill: '#progressFill',
      progressDot: '#progressDot',
      progressLabelTop: '.progress-label.top',
      progressLabelBottom: '.progress-label.bottom',
      bottomPanel: '.bottom-panel',
      compass: '#compass',
    };

    for (const [name, selector] of Object.entries(uiElements)) {
      const el = await page.$(selector);
      if (el) {
        const isVisible = await el.isVisible();
        results.uiVisibility[name] = isVisible;
      } else {
        results.uiVisibility[name] = 'not_found';
      }
    }

    console.log('先截取主页面截图...');
    const screenshotPath = '/workspace/page-screenshot.png';
    await page.screenshot({ path: screenshotPath, fullPage: true });
    results.screenshotPath = screenshotPath;

    console.log('测试搜索弹窗...');
    const searchBtn = await page.$('#btnSearch');
    if (searchBtn) {
      await searchBtn.click();
      await page.waitForTimeout(500);
      const searchModal = await page.$('#searchModal');
      if (searchModal) {
        const isHidden = await searchModal.evaluate((el) => el.classList.contains('hidden'));
        results.searchModalWorks = !isHidden;
      }
      const closeSearchBtn = await page.$('#btnCloseSearch');
      if (closeSearchBtn) {
        await closeSearchBtn.click();
        await page.waitForTimeout(300);
      }
    }

    console.log('测试路线详情弹窗...');
    const stepsBtn = await page.$('#btnSteps');
    if (stepsBtn) {
      await stepsBtn.click();
      await page.waitForTimeout(500);
      const stepsModal = await page.$('#stepsModal');
      if (stepsModal) {
        const isHidden = await stepsModal.evaluate((el) => el.classList.contains('hidden'));
        results.stepsModalWorks = !isHidden;
      }
    }

    await browser.close();
  } catch (error) {
    console.error('测试过程出错:', error.message);
    results.pageLoadStatus = 'error: ' + error.message;
    if (browser) {
      try { await browser.close(); } catch (e) {}
    }
  }

  console.log('\n========== 验证结果 ==========');
  console.log(JSON.stringify(results, null, 2));

  fs.writeFileSync('/workspace/verify-results.json', JSON.stringify(results, null, 2));
  console.log('\n结果已保存到 /workspace/verify-results.json');
})();
