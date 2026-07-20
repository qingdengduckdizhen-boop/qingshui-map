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
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedRequests.push({
          url: res.url(),
          status: res.status(),
        });
      }
    });

    await page.goto('http://localhost:8080/', {
      waitUntil: 'networkidle',
      timeout: 30000,
    });

    await page.waitForTimeout(3000);

    console.log('失败的请求:');
    console.log(JSON.stringify(failedRequests, null, 2));

    await browser.close();
  } catch (error) {
    console.error('出错:', error.message);
    if (browser) {
      try { await browser.close(); } catch (e) {}
    }
  }
})();
