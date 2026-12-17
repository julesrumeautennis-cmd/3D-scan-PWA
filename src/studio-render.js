import {show,bind,$,download,busy,escape} from './ui.js'
import {renderPaired} from './bridge.js'
const names=['macro.png','polished.glb','studio.blend','report.json']
async function direct(url,token,glb,progress,signal){
 const endpoint=new URL(url)
 if((endpoint.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(endpoint.hostname))||!token)throw Error('Enter a trusted HTTPS worker address and its private token.')
 const request=async(path,body)=>{
  const r=await fetch(endpoint.href.replace(/\/$/,'')+'/jobs'+path,{method:body?'POST':'GET',body,signal,redirect:'error',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'model/gltf-binary'}:{})}})
  if(!r.ok)throw Error('Blender worker error '+r.status+'. Check the address, token and model.')
  return r
 }
 const {id}=await (await request('',glb)).json()
 if(!/^[a-f0-9]{48}$/.test(id))throw Error('Invalid worker response.')
 for(let i=0;i<600;i++){
  const job=await (await request('/'+id)).json()
  if(job.status==='done'){
   const data={}
   for(const name of names)data[name]=await (await request('/'+id+'/'+name)).arrayBuffer()
   return data
  }
  if(job.status==='failed')throw Error(job.error)
  progress(job.status==='running'?'Rendering in Blender…':'Waiting for an available worker…')
  await new Promise(r=>setTimeout(r,1500))
 }
 throw Error('The render timed out.')
}
export function renderDialog(viewer,present,current){
 const pair=sessionStorage.pair
 show('<h2>Blender studio</h2><p>Send this editable model to Blender for a studio render, a polished GLB and a .blend file. The source views stay here.</p>'+
 (pair?'<button id="paired" class="primary wide">Render on paired Mac</button>':'<p>On your Mac, run <b>Start Studio.command</b> from the project. Scan the private QR code with your phone, then open this panel again. Save your model in Library before switching tabs.</p>')+
 '<details><summary>Connect a private worker</summary><label>Worker address<input id="worker" type="url" placeholder="https://your-worker.example"></label><label>Worker token<input type="password" id="workerKey"></label><button class="wide secondary" id="send">Render with worker</button></details><button id="manual" class="wide secondary">Download GLB for Blender</button>')
 bind('manual',async()=>download(await viewer.exportGLB(),'artefax.glb','model/gltf-binary'))
 async function run(paired){
  const url=$('worker').value,token=$('workerKey').value
  const controller=new AbortController()
  const progress=busy('Blender studio',()=>controller.abort())
  const notify=message=>progress(null,message)
  notify('Preparing the geometry…')
  try{
   const glb=await viewer.exportGLB()
   const files=await (paired?renderPaired(pair,glb,notify,controller.signal):direct(url,token,glb,notify,controller.signal))
   if(controller.signal.aborted)return
   const img=URL.createObjectURL(new Blob([files['macro.png']],{type:'image/png'}))
   show('<h2>Studio render</h2><img alt="Blender macro rendering" src="'+escape(img)+'">'+names.map((name,i)=>'<button class="secondary wide" id="file'+i+'">Download '+name+'</button>').join('')+'<button class="primary wide" id="polished">Open polished mesh</button>',()=>URL.revokeObjectURL(img))
   names.forEach((n,i)=>bind('file'+i,()=>download(files[n],n,n==='macro.png'?'image/png':'application/octet-stream')))
   bind('polished',async()=>{const {importGLB}=await import('./jewels.js');present(await importGLB(files['polished.glb']),{...current,id:null,kind:'Blender model'})})
  }catch(e){if(!controller.signal.aborted)throw e}
 }
 if(pair)bind('paired',()=>run(true))
 bind('send',()=>run(false))
}
