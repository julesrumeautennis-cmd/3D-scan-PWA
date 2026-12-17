import {chromium} from 'playwright'
import {existsSync} from 'node:fs'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
const url=process.env.STUDIO_URL||'http://127.0.0.1:4719'
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser=await chromium.launch({executablePath:existsSync(chrome)?chrome:undefined,args:['--enable-unsafe-swiftshader','--disable-gpu-sandbox']})
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true})
 const errors=[]
 page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
 page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,250))})
 await mkdir('test-results',{recursive:true})
 await page.goto(url,{waitUntil:'networkidle'})
 await page.waitForTimeout(600)
 for(const [width,height] of [[1440,900],[1024,700],[768,900],[390,844],[320,680]]){
  await page.setViewportSize({width,height})
  await page.waitForTimeout(200)
  await page.screenshot({path:'test-results/studio-'+width+'.png',fullPage:true})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 }
 page.setDefaultTimeout(12000)
 const click=id=>page.locator('#'+id).click()
 await page.setViewportSize({width:390,height:844})
// Insert after the mobile viewport switch, before the library save.
await click('focus')
await page.selectOption('#stone','emerald')
await page.selectOption('#cut','oval')
await page.fill('#width','6')
await page.locator('#width').blur()
await page.click('[data-tab=settings]')
await click('turnR')
await click('up')
await page.click('[data-tab=finish]')
await page.waitForTimeout(250)
await page.screenshot({path:'test-results/center-stone.png',fullPage:true})
assert.equal(await page.inputValue('#cut'),'oval')
assert.equal(Number(await page.inputValue('#width')),6)
await click('reset')
 await click('save');await page.fill('#saveName','Test emerald');await click('saveNow')
 await page.waitForSelector('#modal',{state:'hidden'})
 await click('library');await click('load0')
 await page.waitForSelector('#modal',{state:'hidden'})
 assert.equal(await page.inputValue('#stone'),'emerald')
 await click('new');await click('demo');await click('build');await click('fitCenter')
 await page.waitForFunction(()=>document.querySelector('#kind').textContent.startsWith('Demo'))
 await page.waitForTimeout(400)
 await page.screenshot({path:'test-results/reconstruction.png',fullPage:true})
 await page.click('[data-tab=inspect]')
 assert.match(await page.innerText('#metrics'),/Printed card/)
 await page.locator('#polish').fill('0')
 await page.locator('#polish').fill('100')
 await page.check('#detail')
 await click('sources');await page.click('.close')
 await click('export')
 const [download]=await Promise.all([page.waitForEvent('download'),click('glb')])
 await download.saveAs('test-results/scanned.glb')
 await page.click('.close')
 await click('wire');await click('reset');await click('plus')
 await click('render');await page.click('.close')
 await click('new');await page.waitForTimeout(400);await page.screenshot({path:'test-results/capture.png'})
 assert.deepEqual(errors,[])
 if(url.startsWith('https:')){
  await page.evaluate(()=>navigator.serviceWorker.ready)
  await page.context().setOffline(true)
  await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForSelector('#viewport canvas')
  await click('library');await click('load0');await page.waitForSelector('#modal',{state:'hidden'})
  assert.equal(await page.inputValue('#stone'),'emerald')
 }
 console.log('Studio interaction, local save, capture reconstruction and GLB export passed',url)
}finally{await browser.close()}
