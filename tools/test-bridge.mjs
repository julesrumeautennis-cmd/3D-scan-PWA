// Two independent Chromium pages, real WebRTC and Cycles. Keep signaling
// in this test process so CI never depends on a public signaling service.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {build} from 'esbuild'
import {createSample,encodeGLB} from '../src/jewels.js'

const bridge=spawn(process.execPath,['tools/bridge.mjs'],{
  stdio:['ignore','pipe','inherit'],
  env:{...process.env,ARTEFAX_APP_URL:'https://app.example/',ARTEFAX_ACCESS_TOKEN:'',
    ARTEFAX_SIZE:'192',ARTEFAX_SAMPLES:'4'},
})
let browser
try{
  const origin=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Bridge startup timed out.')),20000)
    bridge.once('exit',()=>{clearTimeout(timer);reject(Error('Bridge stopped.'))})
    bridge.stdout.on('data',buf=>{
      const url=buf.toString().match(/http:\/\/127\.0\.0\.1:\d+/)
      if(url){clearTimeout(timer);resolve(url[0])}
    })
  })
  browser=await chromium.launch()
  const context=await browser.newContext()
  const channels=new Map()
  const live=process.env.ARTEFAX_TEST_SIGNAL==='public'
  if(!live)await context.routeWebSocket('**/*',socket=>{
    const src=new URL(socket.url()).searchParams.get('id')
    channels.set(src,socket)
    socket.onMessage(data=>{
      const msg=JSON.parse(data)
      if(process.env.DEBUG_STUDIO) console.log('signal',msg.type)
      if(msg.dst)channels.get(msg.dst)?.send(JSON.stringify({...msg,src}))
    })
    socket.send(JSON.stringify({type:'OPEN'}))
  })
  if(!live)await context.addInitScript(()=>{
    const RTC=window.RTCPeerConnection
    window.RTCPeerConnection=class extends RTC{constructor(){super({iceServers:[]})}}
  })
  const desktop=await context.newPage()
  const timer=setTimeout(()=>browser.close(),55000)
  timer.unref()
  const phone=await context.newPage()
  for(const page of [desktop,phone]){
    page.on('pageerror',e=>console.error(e.message))
    if(process.env.DEBUG_STUDIO)page.on('console',m=>console.log(m.text().slice(0,100)))
  }
  if(process.env.DEBUG_STUDIO)console.log('Bridge started')
  await desktop.goto(origin)
  await desktop.locator('img').waitFor({state:'visible',timeout:15000})
  await desktop.waitForFunction(()=>document.querySelector("img").naturalWidth>0)
  await desktop.evaluate(()=>new MutationObserver(()=>console.log(document.querySelector('output').textContent)).observe(document.querySelector('output'),{childList:true}))
  const pair=await desktop.evaluate(async()=>(await (await fetch('/configuration',{headers:{'X-Artefax':'studio'}})).json()).pair)
  const bundle=await build({entryPoints:['src/bridge.js'],write:false,bundle:true,format:'esm'})
  const data=Buffer.from(await encodeGLB(createSample()))
  await phone.route('https://app.example/**',route=>{
    const name=new URL(route.request().url()).pathname
    if(name==='/bridge.js')return route.fulfill({body:Buffer.from(bundle.outputFiles[0].contents),contentType:'application/javascript'})
    if(name==='/input.glb')return route.fulfill({body:data,contentType:'model/gltf-binary'})
    return route.fulfill({body:'<!doctype html><title>Phone</title>',contentType:'text/html'})
  })
  await phone.goto('https://app.example/')
  const result=await phone.evaluate(async pair=>{
    const {renderPaired}=await import('/bridge.js')
    const input=await (await fetch('/input.glb')).arrayBuffer()
    const files=await renderPaired(pair,input,console.log)
    const glb=files['polished.glb']
    const size=new DataView(glb).getUint32(12,true)
    const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,size)))
    return {report:JSON.parse(new TextDecoder().decode(files['report.json'])),
      editable:doc.nodes.some(n=>n.extras?.artefax)&&doc.nodes.some(n=>n.extras?.center)
        &&doc.nodes.some(n=>n.extras?.setting),
      normals:doc.meshes.every(m=>m.primitives.every(p=>Number.isInteger(p.attributes.NORMAL))),
      sizes:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,v.byteLength]))}
  },pair)
  assert.equal(result.report.objects.filter(o=>o.gem).length,13)
  assert.equal(result.report.resolution,192)
  assert.ok(result.editable && result.normals)
  assert.ok(result.report.objects.every(o=>o.gem||o.inputNormals))
  for(const name of ['macro.png','report.json','studio.blend','polished.glb'])assert.ok(result.sizes[name]>200)
  await desktop.getByText('Render delivered.',{exact:false}).waitFor({timeout:4000})
  console.log('Browser-to-Blender pairing passed.',result.sizes)
}finally{
  if(process.env.DEBUG_STUDIO)console.log('Finishing')
  await browser?.close()
  if(bridge.exitCode===null){
    const exit=once(bridge,'exit')
    bridge.kill('SIGINT')
    await Promise.race([exit,new Promise(done=>{setTimeout(()=>{if(bridge.exitCode===null)bridge.kill('SIGTERM');done()},4000).unref()})])
  }
}
