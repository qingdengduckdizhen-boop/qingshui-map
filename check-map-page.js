const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const results = {
    consoleErrors: [],
    mapLoaded: false,
    mapTileRequests: [],
    locationMarkerVisible: false,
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
      geolocation: { longitude: 116.397428, latitude: 39.90923 },
      permissions: ['geolocation'],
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

    const tileUrls = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('webst') || url.includes('webrd') || url.includes('vdata.amap') || url.includes('map.autonavi')) {
        tileUrls.push(url);
      }
    });

    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('webst') || url.includes('webrd') || url.includes('vdata.amap') || url.includes('map.autonavi')) {
        results.mapTileRequests.push({
          url: url,
          status: res.status(),
          ok: res.ok(),
        });
        if (res.ok()) {
          results.mapLoaded = true;
        }
      }
    });

    console.log('正在加载页面...');
    await page.goto('http://localhost:8080/', {
      waitUntil: 'networkidle',
      timeout: 30000,
    });

    console.log('等待地图加载...');
    await page.waitForTimeout(8000);

    console.log('刷新页面...');
    await page.reload({ waitUntil: 'networkidle', timeout: 30000 });
    
    console.log('再次等待地图加载...');
    await page.waitForTimeout(8000);

    console.log('检查定位标记...');
    try {
      const mapContainer = await page.$('#map');
      if (mapContainer) {
        const markerCount = await page.evaluate(() => {
          const mapEl = document.getElementById('map');
          if (!mapEl) return 0;
          const markers = mapEl.querySelectorAll('.amap-marker');
          return markers.length;
        });
        results.locationMarkerVisible = markerCount > 0;
        results.markerCount = markerCount;
      }
    } catch (e) {
      results.locationMarkerCheckError = e.message;
    }

    console.log('检查地图画布内容...');
    try {
      const mapCanvasInfo = await page.evaluate(() => {
        const mapEl = document.getElementById('map');
        if (!mapEl) return { found: false };
        const canvases = mapEl.querySelectorAll('canvas');
        const result = {
          found: true,
          canvasCount: canvases.length,
          canvasDetails: [],
        };
        canvases.forEach((canvas, idx) => {
          const rect = canvas.getBoundingClientRect();
          result.canvasDetails.push({
            index: idx,
            width: canvas.width,
            height: canvas.height,
            cssWidth: rect.width,
            cssHeight: rect.height,
            display: getComputedStyle(canvas).display,
            visibility: getComputedStyle(canvas).visibility,
          });
        });
        return result;
      });
      results.mapCanvasInfo = mapCanvasInfo;
    } catch (e) {
      results.mapCanvasCheckError = e.message;
    }

    console.log('截取完整页面截图...');
    const screenshotPath = '/workspace/full-page-screenshot.png';
    await page.screenshot({ path: screenshotPath, fullPage: true });
    results.screenshotPath = screenshotPath;

    await browser.close();
  } catch (error) {
    console.error('检查过程出错:', error.message);
    results.error = error.message;
    if (browser) {
      try { await browser.close(); } catch (e) {}
    }
  }

  console.log('\n========== 检查结果 ==========');
  console.log(JSON.stringify(results, null, 2));

  fs.writeFileSync('/workspace/check-results.json', JSON.stringify(results, null, 2));
  console.log('\n结果已保存到 /workspace/check-results.json');
})();
