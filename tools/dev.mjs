import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
import supervise from '../api/supervise.js'
import './build.mjs'
try{process.loadEnvFile('.env.openai.local')}catch(e){if(e.code!=='ENOENT')throw e}
try{ process.loadEnvFile('.env.local') }catch(e){if(e.code!=='ENOENT')throw e}
const types={'.pdf':'application/pdf','.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}
createServer(async(req,res)=>{
 try{
  const p=new URL(req.url,'http://localhost').pathname
  if(p==='/api/supervise'){
   const pieces=[]
   let length=0
   for await(const chunk of req){length+=chunk.length;if(length>3200000)throw Error();pieces.push(chunk)}
   if(length)req.body=JSON.parse(Buffer.concat(pieces))
   return await supervise(req,res)
  }
  if(!/^\/[a-zA-Z0-9._-]*$/.test(p))throw Error()
  const file=p==='/'?'/index.html':p
  const data=await readFile('dist'+file)
  res.writeHead(200,{'Content-Type':types[extname(file)]||'text/plain','Cache-Control':'no-store'})
  res.end(data)
 }catch{res.writeHead(404);res.end('Not found')}
}).listen(Number(process.env.PORT||4173),'127.0.0.1',()=>console.log('Artefax studio ready'))
