async page => {
  // Read-only edge checks (no Test Mode, no sample data, no Supabase writes).
  const origin = await page.evaluate(() => location.origin), results = [], errors = [], writes = [];
  const check = (ok,label) => { if (!ok) throw Error(label); results.push(label); };
  page.on('pageerror',e => errors.push(e.message));
  page.on('console',m => {if(m.type()==='error') errors.push(m.text());});
  page.on('request',r => {if(r.url().includes('.supabase.co/') && ['POST','PATCH','PUT','DELETE'].includes(r.method()) && !r.url().includes('/rpc/booking_busy_intervals')) writes.push(r.method());});
  await page.goto(origin+'/#book', {waitUntil:'domcontentloaded'});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.documentElement.dataset.faithReady === 'true');
  await page.locator('[data-pick-service="retwist"]').click();
  await page.locator('#book-mobile-btn').click();
  await page.locator('#book-address').fill('401 E Jefferson St, Phoenix, AZ 85004');
  await page.route('**/findAddressCandidates?**',route=>route.abort('failed'));
  await page.locator('#estimate-travel').click();
  await page.waitForFunction(()=>!document.querySelector('#estimate-travel').disabled);
  check((await page.locator('#mobile-map-status').innerText()).includes('Map or route unavailable'),'Offline geocoder provides a clear manual fee fallback');
  await page.locator('#mobile-fee-tier').selectOption('35');
  check(await page.locator('#booking-total').innerText()==='$105','Offline travel-tier fallback recalculates fee');
  await page.unroute('**/findAddressCandidates?**');
  await page.locator('#book-studio-btn').click();
  await page.locator('[data-pick-service="fullhead"]').click();
  check(await page.locator('#booking-deposit').innerText()==='$50','Reattachment uses $50 deposit');
  check(writes.length===0,'Edge checks caused zero Supabase writes');
  // One network error is expected from the deliberately aborted offline test.
  check(errors.filter(e=>!e.includes('net::ERR_FAILED')).length===0,'No application errors during edge checks');
  return {width:page.viewportSize().width,results,writes,expectedOfflineErrors:errors};
}
