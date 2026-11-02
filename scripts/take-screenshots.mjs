import { chromium } from 'playwright';

const screenshots = [
  { name: '01-home', url: 'http://127.0.0.1:3010/', viewport: { width: 1280, height: 800 } },
  { name: '02-overview', url: 'http://127.0.0.1:3010/p/par_e7fff92f0ce34116b9e7f5ced47b584a.lPAJMSake9vs9tVyh91Mu9Ja5mEA_JwVLibrvtc3Xxs', viewport: { width: 1280, height: 800 } },
  { name: '03-stance', url: 'http://127.0.0.1:3010/p/par_e7fff92f0ce34116b9e7f5ced47b584a.lPAJMSake9vs9tVyh91Mu9Ja5mEA_JwVLibrvtc3Xxs', tab: '내 입장', viewport: { width: 1280, height: 800 } },
  { name: '04-cases', url: 'http://127.0.0.1:3010/p/par_e7fff92f0ce34116b9e7f5ced47b584a.lPAJMSake9vs9tVyh91Mu9Ja5mEA_JwVLibrvtc3Xxs', tab: '사례', viewport: { width: 1280, height: 800 } },
  { name: '05-brief', url: 'http://127.0.0.1:3010/p/par_e7fff92f0ce34116b9e7f5ced47b584a.lPAJMSake9vs9tVyh91Mu9Ja5mEA_JwVLibrvtc3Xxs', tab: '브리프', viewport: { width: 1280, height: 800 } },
  { name: '06-decisions', url: 'http://127.0.0.1:3010/p/par_e7fff92f0ce34116b9e7f5ced47b584a.lPAJMSake9vs9tVyh91Mu9Ja5mEA_JwVLibrvtc3Xxs', tab: '결정', viewport: { width: 1280, height: 800 } },
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

for (const shot of screenshots) {
  await page.setViewportSize(shot.viewport);
  await page.goto(shot.url, { waitUntil: 'networkidle' });
  
  if (shot.tab) {
    await page.getByRole('tab', { name: shot.tab }).click();
    await page.waitForTimeout(1000);
  }
  
  await page.screenshot({ path: `.github/assets/${shot.name}.png`, fullPage: false });
  console.log(`✓ ${shot.name}.png`);
}

await browser.close();
console.log('스크린샷 촬영 완료');
