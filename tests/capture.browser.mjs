// Run after npm run build. No physical camera, external services or API keys
// are needed. This exercises the browser's actual encoder, decoder, seek and
// MediaStream frame path, with synthetic input rather than a real phone.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright'

const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser=await chromium.launch({executablePath:existsSync(chrome)?chrome:undefined,args:['--enable-unsafe-swiftshader']})
try {
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',async route=>{
    const {hostname,pathname}=new URL(route.request().url())
    if(hostname!=='capture.test'||!/^\/[a-zA-Z0-9._-]*$/.test(pathname)) return route.abort()
    const file=pathname==='/'?'/index.html':pathname
    const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}
    return route.fulfill({body:await readFile('dist'+file),contentType:mime[extname(file)]})
  })
  await page.goto('https://capture.test/')
  const fixture=await build({stdin:{resolveDir:process.cwd(),contents:`
    import {makeDemoFrames} from './src/recon-demo.js'
    const frames=makeDemoFrames({count:32,size:448})
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=448
    const ctx=canvas.getContext('2d')
    let frame=0
    function next() {ctx.putImageData(frames[frame++%frames.length].image,0,0)}
    next()
    window.recordClip=async()=>{
      const chunks=[]
      const stream=canvas.captureStream(18)
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:3000000})
      const done=new Promise(resolve=>recorder.onstop=resolve)
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
      recorder.start()
      for(let i=0;i<32;i++) {
        next()
        await new Promise(resolve=>setTimeout(resolve,110))
      }
      recorder.stop()
      await done
      stream.getTracks().forEach(t=>t.stop())
      const dt=new DataTransfer()
      dt.items.add(new File(chunks,'studio.webm',{type:'video/webm'}))
      const picker=document.getElementById('videoFile')
      picker.files=dt.files
      picker.dispatchEvent(new Event('change'))
    }
    window.simulateCamera=()=>{
      frame=0;next()
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{
        getUserMedia:async()=>{
          const stream=canvas.captureStream(12)
          window.cameraStream=stream
          return stream
        }
      }})
      window.advance=setInterval(next,450)
    }
  `},bundle:true,write:false})
  await page.addScriptTag({content:fixture.outputFiles[0].text})
  const click=id=>page.locator('#'+id).click()
  async function verify(source) {
    await page.waitForSelector('#build',{timeout:45000})
    await click('build')
    await page.waitForFunction(s=>document.getElementById('local')||document.getElementById('kind').textContent.startsWith(s),source)
    if(await page.locator('#local').count())await click('local')
    await page.waitForFunction(s=>document.getElementById('kind').textContent.startsWith(s),source)
    await page.click('[data-tab=inspect]')
    assert.match(await page.innerText('#metrics'),/Printed card/)
  }
  await click('new')
  await page.evaluate(()=>window.recordClip())
  await verify('Video')
  await click('new')
  await page.evaluate(()=>window.simulateCamera())
  await click('openCamera')
  await click('record')
  await verify('Camera')
  const ended=await page.evaluate(()=>{
    clearInterval(window.advance)
    return window.cameraStream.getTracks().every(t=>t.readyState==='ended')
  })
  assert.ok(ended,'The live camera should stop before reconstruction')
  assert.deepEqual(errors,[])
  console.log('WebM decoding and simulated live camera capture both produced calibrated meshes.')
} finally {
  await browser.close()
}
