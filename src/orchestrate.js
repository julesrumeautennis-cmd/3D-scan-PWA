import {Group,Mesh} from 'three'
import {metalMaterial,createSample} from './jewels.js'
import {reconstruct} from './reconstruct.js'
import {makeDemoFrames} from './recon-demo.js'
import {show,close,busy,$,escape,fail,bind} from './ui.js'
import {applyPlan} from './seating.js'
function jpeg(image){
 const c=document.createElement('canvas');c.width=image.width;c.height=image.height
 c.getContext('2d').putImageData(image,0,0)
 return c.toDataURL('image/jpeg',.85)
}
function pickViews(photos){
 return Array.from({length:Math.min(5,photos.length)},(_,i)=>photos[Math.floor(i*photos.length/5)])
}
export async function supervise(images,phase,signal){
 const r=await fetch('/api/supervise',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(sessionStorage.pass||'')},body:JSON.stringify({images,phase}),signal})
 const result=await r.json()
 if(!r.ok)throw Error(result.error)
 return result
}
export function startPipeline(input,options,present){
 const {source}=options
 show('<h2>Build your model</h2><p>'+(input?input.length+' views ready.':'This demo uses 24 synthetic views of a solitaire on the calibration card.')+' The mesh is built on this device.</p><label class="line"><input type="checkbox" id="useAI" '+(sessionStorage.pass?'checked':'')+'>Include Astra 6.3 supervision</label><div id="aiOptions"><p class="small">Send five reference views to OpenAI for a quality check and suggested gemstone positions. Uses the studio owner’s API credits.</p><label>Private studio pass<input type="password" id="pass" autocomplete="off" placeholder="Pair or enter your studio pass"></label></div><button class="primary wide" id="build">Build model</button>')
 $('pass').value=sessionStorage.pass||''
 const update=()=>{$('aiOptions').hidden=!$('useAI').checked}
 $('useAI').onchange=update;update()
 bind('build',async()=>{
  const ai=$('useAI').checked
  if(ai&&!$('pass').value.trim()){ $('pass').focus();$('pass').placeholder='Enter the pass from your Mac';return }
  if(ai)sessionStorage.pass=$('pass').value.trim()
  const controller=new AbortController(),signal=controller.signal
  const progress=busy('Reconstructing',()=>controller.abort())
  progress(null,'Preparing reference views…')
  await new Promise(r=>setTimeout(r,60))
  const frames=input||makeDemoFrames({object:createSample({flat:true})})
  const photos=frames.map(f=>jpeg(f.image))
  const planPromise=ai?supervise(pickViews(photos),'plan',signal).catch(e=>({error:e.message})):null
  const {geometry,diagnostics:d}=await reconstruct(frames,{...options,signal,onProgress:progress})
  if(ai)progress(null,'Astra 6.3 is checking views and stone positions…')
  const plan=await planPromise
  if(signal.aborted)return
  const group=new Group(),metal=metalMaterial('yellow-gold')
  group.name='Captured piece'
  const body=new Mesh(geometry,metal)
  body.name='Isolated metal';body.userData={...metal.userData}
  group.add(body)
  const finish=use=>{
   if(use){
    const frame=frames[0].image
    d.proposed=applyPlan(group,plan,d.projections.find(p=>p.frameIndex===0),frame.width,frame.height)
    d.warnings.unshift(d.proposed+' proposed stones placed. Check their seats and sizes against the reference views.')
   }
   close()
   present(group,{title:source==='Demo'?'Demo scan':'New scan',kind:source+' scan',d,photos,plan})
  }
  if(!ai)return finish(false)
  const canApply=!plan.error&&plan.decision!=='recapture'
  show('<h2>'+(plan.error?'Review unavailable':plan.decision==='recapture'?'Retake recommended':'Astra review')+'</h2><p>'+escape(plan.error||plan.reason)+'</p>'+(canApply?'<p>'+plan.stones.length+' candidates · '+escape(plan.metal.replaceAll('-',' '))+'. These are visual estimates. Only confident surface hits are placed.</p><button class="primary wide" id="applyPlan">Apply suggestions</button>':'')+'<button class="secondary wide" id="local">Keep mesh only</button><button class="wide" id="retake">Scan again</button>')
  if(canApply)bind('applyPlan',()=>finish(true))
  bind('local',()=>finish(false));bind('retake',()=>{close();$('new').click()})
 })
}
export async function inspect(current,viewer){
 const img=new Image();img.src=viewer.snapshot();await img.decode()
 const canvas=document.createElement('canvas')
 const scale=Math.min(1,650/Math.max(img.width,img.height))
 canvas.width=img.width*scale;canvas.height=img.height*scale
 const ctx=canvas.getContext('2d');ctx.fillStyle='#eeeae2';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height)
 const abort=new AbortController()
 busy('Inspecting the mesh',()=>abort.abort())(null,'Comparing your current view with the capture…')
 try{
  const result=await supervise([...pickViews(current.photos),canvas.toDataURL('image/jpeg',.85)],'inspect',abort.signal)
  if(abort.signal.aborted)return
  current.review=result.reason
  show('<h2>Inspection</h2><p>'+escape(result.reason)+'</p><p class="small">Astra 6.3 · Visual feedback only. Verify dimensions independently.</p><button class="primary wide" id="doneReview">Done</button>')
  bind('doneReview',close)
 }catch(e){if(!abort.signal.aborted)fail(e)}
}
