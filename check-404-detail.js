const { chromium } = require('playwright');

(async () => {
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

    const failedRequests = [];
    const consoleErrors = [];
    
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push({
          text: msg.text(),
          args: msg.args().map(a => a.toString()),
        });
      }
    });

    page.on('requestfailed', (req) => {
      failedRequests.push({
        url: req.url(),
        failure: req.failure(),
      });
    });

    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedRequests.push({
          url: res.url(),
          status: res.status(),
          statusText: res.statusText(),
        });
      }
    });

    await page.goto('http://localhost:8080/', {
      waitUntil: 'networkidle',
      timeout: 30000,
    });

    await page.waitForTimeout(5000);
    
    console.log('--- 第一次加载后的失败请求 ---');
    console.log(JSON.stringify(failedRequests, null, 2));
    console.log('--- 第一次加载后的控制台错误 ---');
    console.log(JSON.stringify(consoleErrors, null, 2));
    
    failedRequests.length = 0;
    consoleErrors.length = 0;
    
    console.log('\n--- 刷新页面 ---');
    await page.reload({ waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(5000);
    
    console.log('--- 刷新后的失败请求 ---');
    console.log(JSON.stringify(failedRequests, null, 2));
    console.log('--- 刷新后的控制台错误 ---');
    console.log(JSON.stringify(consoleErrors, null, 2));

    await browser.close();
  } catch (error) {
    console.error('出错:', error.message);
    if (browser) {
      try { await browser.close(); } catch (e) {}
    }
  }
})();
