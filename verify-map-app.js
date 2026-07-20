const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const results = {
    pageLoadStatus: 'unknown',
    consoleErrors: [],
    amapLoaded: false,
    amapRequests: [],
    uiVisibility: {},
    searchModalWorks: false,
    tabSwitchWorks: false,
    tabSwitchDetails: {},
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
      if (url.includes('amap.com') || url.includes('autonavi.com')) {
        amapUrls.push(url);
      }
    });

    page.on('response', (res) => {
      const url = res.url();
      if (url.includes('amap.com') || url.includes('autonavi.com')) {
        results.amapRequests.push({
          url: url,
          status: res.status(),
          ok: res.ok(),
        });
        if (res.ok() && (url.includes('webst') || url.includes('webrd') || url.includes('vdata'))) {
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

    await page.waitForTimeout(5000);

    console.log('检查 UI 元素可见性...');
    const uiElements = {
      右上角图层按钮: '.layer-btn',
      右侧橙色反馈按钮: '.feedback-btn',
      右侧白色定位按钮: '.locate-btn',
      左下角天气卡片: '.weather-card',
      天气温度27度: '.weather-temp',
      底部搜索栏: '.search-bar',
      搜索栏搜索图标: '.search-bar .search-icon',
      搜索栏占位文字: '.search-bar .search-placeholder',
      搜索栏麦克风图标: '.search-bar .mic-icon',
      搜索栏底部小横条: '.search-bar .bottom-handle',
      底部导航栏: '.bottom-nav',
      导航探索: '.nav-item[data-tab="explore"]',
      导航路线: '.nav-item[data-tab="route"]',
      导航我的: '.nav-item[data-tab="mine"]',
      我的小红点: '.nav-dot',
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

    const exploreActive = await page.evaluate(() => {
      const el = document.querySelector('.nav-item[data-tab="explore"]');
      return el ? el.classList.contains('active') : false;
    });
    results.uiVisibility['探索高亮状态'] = exploreActive;

    console.log('截取完整首页截图...');
    const screenshotPath = '/workspace/homepage-screenshot.png';
    await page.screenshot({ path: screenshotPath, fullPage: true });
    results.screenshotPath = screenshotPath;

    console.log('测试搜索弹窗...');
    const searchBar = await page.$('.search-bar');
    if (searchBar) {
      await searchBar.click();
      await page.waitForTimeout(500);
      
      const searchModal = await page.$('#searchModal');
      const modalVisible = searchModal ? !(await searchModal.evaluate((el) => el.classList.contains('hidden'))) : false;
      
      const topSearchBox = await page.$('.search-modal-top');
      const cancelBtn = await page.$('#btnCancelSearch');
      const historySection = await page.$('.search-section .section-title');
      const hotList = await page.$('.hot-list');
      
      const allElementsPresent = modalVisible && !!topSearchBox && !!cancelBtn && !!historySection && !!hotList;
      results.searchModalWorks = allElementsPresent;
      results.searchModalDetails = {
        modalVisible,
        topSearchBox: !!topSearchBox,
        cancelBtn: !!cancelBtn,
        historySection: !!historySection,
        hotList: !!hotList,
      };

      console.log('测试取消按钮...');
      if (cancelBtn) {
        await cancelBtn.click();
        await page.waitForTimeout(300);
        const modalHidden = searchModal ? await searchModal.evaluate((el) => el.classList.contains('hidden')) : true;
        results.searchModalCancelWorks = modalHidden;
      }
    }

    console.log('测试底部导航 Tab 切换...');
    let toastMessages = [];
    
    const routeTab = await page.$('.nav-item[data-tab="route"]');
    if (routeTab) {
      await routeTab.click();
      await page.waitForTimeout(300);
      
      const routeActive = await page.evaluate(() => {
        const el = document.querySelector('.nav-item[data-tab="route"]');
        return el ? el.classList.contains('active') : false;
      });
      
      const toastVisible = await page.evaluate(() => {
        const toast = document.getElementById('toast');
        if (!toast) return false;
        return !toast.classList.contains('hidden');
      });
      
      const toastText = await page.evaluate(() => {
        const toast = document.getElementById('toast');
        return toast ? toast.textContent : '';
      });
      
      results.tabSwitchDetails.route = {
        activeChanged: routeActive,
        toastShown: toastVisible,
        toastText: toastText,
      };
      toastMessages.push(toastText);
    }

    await page.waitForTimeout(2500);

    const mineTab = await page.$('.nav-item[data-tab="mine"]');
    if (mineTab) {
      await mineTab.click();
      await page.waitForTimeout(300);
      
      const mineActive = await page.evaluate(() => {
        const el = document.querySelector('.nav-item[data-tab="mine"]');
        return el ? el.classList.contains('active') : false;
      });
      
      const toastVisible = await page.evaluate(() => {
        const toast = document.getElementById('toast');
        if (!toast) return false;
        return !toast.classList.contains('hidden');
      });
      
      const toastText = await page.evaluate(() => {
        const toast = document.getElementById('toast');
        return toast ? toast.textContent : '';
      });
      
      results.tabSwitchDetails.mine = {
        activeChanged: mineActive,
        toastShown: toastVisible,
        toastText: toastText,
      };
      toastMessages.push(toastText);
    }

    results.tabSwitchWorks = 
      results.tabSwitchDetails.route?.activeChanged && 
      results.tabSwitchDetails.route?.toastShown &&
      results.tabSwitchDetails.mine?.activeChanged && 
      results.tabSwitchDetails.mine?.toastShown;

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
