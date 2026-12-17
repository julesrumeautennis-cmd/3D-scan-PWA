// Local-only desktop companion. No credentials or user models are written to dist/.
import {createServer} from 'node:http'
import {randomBytes,randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import QRCode from 'qrcode'
import {build} from 'esbuild'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
try{process.loadEnvFile('.env.local')}catch(e){if(e.code!=='ENOENT')throw e}
const app=new URL(process.env.ARTEFAX_APP_URL||'https://3d-scan-pwa.vercel.app/')
const local=['localhost','127.0.0.1'].includes(app.hostname)
if (app.username||app.password||(app.protocol!=='https:'&&!(local&&app.protocol==='http:'))) {
  throw Error('Use an HTTPS ARTEFAX_APP_URL or a loopback development address.')
}
const token=randomBytes(32).toString('base64url')
const pair=randomUUID()+'.'+randomBytes(32).toString('base64url')
const params=new URLSearchParams({pair})
if(process.env.ARTEFAX_ACCESS_TOKEN)params.set('pass',process.env.ARTEFAX_ACCESS_TOKEN)
app.hash=params.toString()
const qr=await QRCode.toBuffer(app.toString(),{width:512,margin:4,errorCorrectionLevel:'M'})
const js=(await build({entryPoints:['tools/bridge-browser.js'],bundle:true,write:false,
  minify:true,target:'es2022',format:'esm'})).outputFiles[0].contents
const html=`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Artefax · Blender studio</title>
<style>
body{background:#f6f4ed;color:#1e2b27;min-height:100dvh;margin:0;display:grid;place-items:center;font:16px/1.5 system-ui}
main{max-width:460px;text-align:center;padding:24px}b{font-size:13px;letter-spacing:.17em}
h1{font:42px/1.1 Georgia,serif;letter-spacing:-.03em;margin:24px 0 12px}
img{width:min(80vw,310px);border-radius:12px;margin:15px 0 8px}p,small{color:#555d55;display:block}
output{display:block;font-weight:600;margin-bottom:16px}
</style>
<main><b>ARTEFAX &nbsp; / &nbsp; BLENDER</b><h1>Pair your phone</h1>
<p>Scan this code with your phone’s camera. Keep this window open while Blender renders your model.</p>
<img alt="Private pairing QR code" hidden><output aria-live="polite">Opening the secure studio…</output>
<small>Keep this code private. It grants access to this render session and may include your app pass. Stop the command to revoke the pairing.</small></main>
<script type="module" src="/studio.js"></script></html>`
let origin,worker
const server=createServer((req,res)=>{
  const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'self'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; connect-src 'self' https://0.peerjs.com wss://0.peerjs.com "+worker}
  function send(code,type,body){res.writeHead(code,{...headers,'Content-Type':type});res.end(body)}
  if (!worker||req.method!=='GET'||'http://'+req.headers.host!==origin||
      (req.headers.origin&&req.headers.origin!==origin)||
      ![undefined,'none','same-origin'].includes(req.headers['sec-fetch-site'])) return send(403,'text/plain','Forbidden')
  if(req.url==='/')return send(200,'text/html; charset=utf-8',html)
  if(req.url==='/studio.js')return send(200,'text/javascript',js)
  if(req.url==='/pair.png')return send(200,'image/png',qr)
  if(req.url==='/configuration'&&req.headers['x-artefax']==='studio'){
    return send(200,'application/json',JSON.stringify({worker,token,pair}))
  }
  send(404,'text/plain','Not found')
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
origin='http://127.0.0.1:'+server.address().port
const env=Object.fromEntries(['HOME','PATH','LANG','SystemRoot','TMP','TEMP','TMPDIR','BLENDER_EXE','ARTEFAX_SIZE','ARTEFAX_SAMPLES']
  .filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
const child=spawn(process.env.PYTHON||'python3',['-u','blender/worker.py'],{
  env:{...env,ARTEFAX_WORKER_TOKEN:token,ARTEFAX_ORIGINS:origin,ARTEFAX_PORT:'0'},
  stdio:['ignore','pipe','inherit'],
})
let stopped=false
function stop(){
  if(stopped)return
  stopped=true
  server.close()
  if(child.exitCode===null&&!child.killed)child.kill('SIGINT')
}
child.on('error',e=>{console.error(e.message);process.exitCode=1;stop()})
child.on('exit',code=>{if(!stopped)process.exitCode=code||1;stop()})
process.on('SIGINT',stop)
process.on('SIGTERM',stop)
let pending=''
child.stdout.setEncoding('utf8')
child.stdout.on('data',data=>{
  pending+=data
  while(pending.includes('\n')){
    const i=pending.indexOf('\n'),line=pending.slice(0,i)
    pending=pending.slice(i+1)
    if(!worker&&/^Studio ready at http:\/\/127\.0\.0\.1:\d+$/.test(line.trim())){
      worker=line.trim().split(' ').at(-1)
      console.log('Open the private Blender studio on this computer at '+origin)
      console.log('QR destination '+app.origin+' • Stop with Ctrl+C.')
      if(process.argv.includes('--open') && process.platform==='darwin') {
        const opener=spawn('/usr/bin/open',[origin],{stdio:'ignore'})
        opener.on('error',()=>console.warn('Open the address above in your browser.'))
      }
    }else console.log(line)
  }
})
