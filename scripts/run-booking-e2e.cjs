// Uses the installed Playwright CLI's browser engine when no local dependency exists.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
let chromium;
try { ({chromium} = require('playwright')); }
catch { ({chromium} = require(path.join(process.env.APPDATA,'npm/node_modules/@playwright/cli/node_modules/playwright'))); }
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    for (const width of [1440,390]) {
      const context = await browser.newContext({viewport:{width,height:width===1440?1000:844},timezoneId:'America/New_York'});
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      await page.goto((process.argv[2] || 'http://127.0.0.1:8817')+'/#book',{waitUntil:'domcontentloaded'});
      for (const file of ['booking-e2e.js','booking-edge-e2e.js']) {
        const run = vm.runInThisContext('('+fs.readFileSync(path.join(__dirname,file),'utf8')+')');
        const result = await run(page);
        console.log(JSON.stringify({suite:file,...result}));
      }
      await context.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
