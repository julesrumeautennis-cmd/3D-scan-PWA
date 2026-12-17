import {analyzeBand} from './band-fit.js'
import {buildBand,readRelief} from './band.js'
import {detectCard} from './reconstruct.js'
import {finishGeometry} from './finish.js'
import {Group,Mesh} from 'three'
import {metalMaterial,createSample} from './jewels.js'
import {reconstruct} from './reconstruct.js'
import {makeDemoFrames} from './recon-demo.js'
import {show,close,busy,$,escape,fail,bind} from './ui.js'
import {applyPlan,crownFit,suggestCenter,rankReferences} from './seating.js'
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
 const band=input&&!input.slice(0,4).some(f=>detectCard(f.image))?analyzeBand(input,options.diameterMM):null
 let relief=band?readRelief(input,band):null
 if(band){
  $('useAI').parentElement.insertAdjacentHTML('beforebegin','<label class="line"><input type="checkbox" id="bandMode" checked>Fit a circular band</label><div id="bandOptions"><p class="small">The inner opening spans about '+Math.round(band.innerMM/options.diameterMM*100)+'% of the outside width. Scale is approximate.</p>'+(relief?'<p>Detected '+relief.count+' repeats. A single visible motif will be wrapped around the band. Depth is estimated from contrast.</p><details><summary>Adjust pattern</summary><label>Repetitions (0 for plain)<input type="number" step="1" min="0" max="24" id="periods" value="'+relief.count+'"></label><label>Relief depth<input type="range" id="depth" min="0" max="23" value="16"></label></details>':'')+'</div>')
  $('bandMode').onchange=()=>{$('bandOptions').hidden=!$('bandMode').checked}
 }
 $('pass').value=sessionStorage.pass||''
 const update=()=>{$('aiOptions').hidden=!$('useAI').checked}
 $('useAI').onchange=update;update()
 bind('build',async()=>{
  const circular=!!$('bandMode')?.checked
  if(circular&&relief){
   options.depth=Number($('depth').value)/100
   const n=Number($('periods').value)
   if(!Number.isInteger(n)||n!==0&&(n<6||n>24)){$('periods').setCustomValidity('Use 0 or 6 to 24 repeats.');$('periods').reportValidity();return}
   if(n!==relief.count)relief=n?readRelief(input,band,n):null
  }
  const ai=$('useAI').checked
  if(ai&&!$('pass').value.trim()){ $('pass').focus();$('pass').placeholder='Enter the pass from your Mac';return }
  if(ai)sessionStorage.pass=$('pass').value.trim()
  const controller=new AbortController(),signal=controller.signal
  const progress=busy('Reconstructing',()=>controller.abort())
  progress(null,'Preparing reference views…')
  await new Promise(r=>setTimeout(r,60))
  if(signal.aborted)return
  const frames=input||makeDemoFrames({object:createSample({flat:true}),size:448})
  if(!input)options.resolution=160
  const photos=frames.map(f=>jpeg(f.image))
  const {geometry,diagnostics:d}=circular?buildBand(frames,band,options,relief):await reconstruct(frames,{...options,signal,onProgress:progress})
  if(ai)progress(null,'Astra 6.3 is checking views and stone positions…')
  const fit=circular?null:crownFit(geometry)
  const references=d.references||rankReferences(d,fit)
  d.references=references
  const plan=ai ? await supervise(references.map(i=>photos[i]),'plan',signal).catch(e=>({error:e.message})) : null
  if(signal.aborted)return
  if(!circular)finishGeometry(geometry)
  const group=new Group(),metal=metalMaterial(circular?'silver':'yellow-gold')
  group.name='Captured piece'
  const body=new Mesh(geometry,metal)
  body.name='Isolated metal';body.userData={...metal.userData,finishStrength:circular?0:1}
  group.add(body)
  if(fit)group.userData.inspectionAxis=fit.dir.toArray()
  const finish=use=>{
   if(use==='center'){
    suggestCenter(group,fit)
    d.warnings.unshift('A placeholder gemstone was fitted from the raised setting. Select the correct cut and material. Removing the stone restores the original seat.')
   }else if(use&&circular){
    body.material=metalMaterial(plan.metal)
    body.userData.metal=plan.metal
    if(plan.stones.length)d.warnings.unshift('Place stones manually on this repeated band. Estimated camera angles cannot locate individual settings reliably.')
   }else if(use){
    const frame=frames[references[0]].image
    d.proposed=applyPlan(group,plan,d.projections.find(p=>p.frameIndex===references[0]),frame.width,frame.height,fit)
    d.warnings.unshift(d.proposed+' proposed stones placed. Check their seats and sizes against the reference views.')
   }
   close()
   present(group,{title:circular?'Band ring':source==='Demo'?'Demo scan':'New scan',kind:source+' scan',d,photos,plan})
  }
  if(!ai&&!fit)return finish(false)
  const localFit=fit?'<p>A raised setting measures about '+fit.width.toFixed(1)+' mm across. Fit an editable diamond placeholder and recess the seat? You can change or remove it later.</p><button id="fitCenter" class="secondary wide">Fit center stone</button>':''
  if(!ai){
   show('<h2>Raised setting found</h2>'+localFit+'<button class="wide" id="local">Keep mesh only</button>')
   bind('fitCenter',()=>finish('center'));bind('local',()=>finish(false))
   return
  }
  const canApply=!plan.error&&plan.decision!=='recapture'
  show('<h2>'+(plan.error?'Review unavailable':plan.decision==='recapture'?'Retake recommended':'Astra review')+'</h2><p>'+escape(plan.error||plan.reason)+'</p>'+(canApply?'<p>'+plan.stones.length+' candidates · '+escape(plan.metal.replaceAll('-',' '))+'. These are visual estimates. Only confident surface hits are placed.</p><button class="primary wide" id="applyPlan">Apply suggestions</button>':'')+localFit+'<button class="secondary wide" id="local">Keep mesh only</button><button class="wide" id="retake">Scan again</button>')
  if(fit)bind('fitCenter',()=>finish('center'))
  if(canApply){if(circular)$('applyPlan').textContent='Apply metal finish';bind('applyPlan',()=>finish(true))}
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
