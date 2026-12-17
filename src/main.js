import './style.css'
import {Box3,Vector3} from 'three'
import {createViewer,createSample,importGLB,stones,cuts,metals} from './jewels.js'
import {$,show,bind,escape,fail,close,download,icon,toast} from './ui.js'
import {list,remove,save} from './library.js'
import {startPipeline,inspect} from './orchestrate.js'
import {renderDialog} from './studio-render.js'
import {openCapture} from './capture.js'

const fragment=new URLSearchParams(location.hash.slice(1))
for(const key of ['pass','pair'])if(fragment.has(key))sessionStorage[key]=fragment.get(key)
if(fragment.has('pair')||fragment.has('pass'))history.replaceState(null,'',location.pathname)
if('serviceWorker' in navigator&&location.hostname!=='127.0.0.1')navigator.serviceWorker.register('/sw.js').catch(()=>toast('Offline storage is unavailable.'))
const options=data=>data.map(o=>'<option value="'+escape(o.id)+'">'+escape(o.name)+'</option>').join('')
$('stone').innerHTML=options(stones)
$('cut').innerHTML=options(cuts)
$('move').insertAdjacentHTML('afterend','<div class="tuning"><button id="turnL">−15°</button><button id="turnR">+15°</button><button id="down">−0.15 mm</button><button id="up">+0.15 mm</button></div>')
let viewer,current,metal,wire=false,placing=false
const stoneConfig=()=>({stone:$('stone').value,cut:$('cut').value,widthMM:Math.min(30,Math.max(.3,Number($('width').value)||1))})
function swatches(id,data,onChange){
 $(id).innerHTML=data.map(s=>'<button style="--color:'+s.color+'" aria-label="'+escape(s.name)+'" title="'+escape(s.name)+'" data-id="'+s.id+'"></button>').join('')
 $(id).onclick=e=>{const item=e.target.closest('button');if(item)onChange(item.dataset.id)}
}
const all=(selector,fn)=>document.querySelectorAll(selector).forEach(fn)
function colors(){
 const stone=stones.find(s=>s.id===$('stone').value)
 $('gemName').textContent=stone.name
 $('gemDot').style.setProperty('--color',stone.color)
 $('metalName').textContent=metals.find(s=>s.id===metal)?.name||'Metal'
 all('#gemGrid button',b=>b.setAttribute('aria-pressed',b.dataset.id===stone.id))
 all('#metalGrid button',b=>b.setAttribute('aria-pressed',b.dataset.id===metal))
}
function updateStone(){
 const s=stoneConfig();$('width').value=s.widthMM
 if(placing)viewer.placeStone(s)
 else viewer.setStone(s)
 colors()
}
swatches('metalGrid',metals.slice(0,5),id=>{metal=id;viewer.setMetal(id);colors()})
$('metalGrid').insertAdjacentHTML('beforeend','<button id="moreMetal" title="All metals" aria-label="All metals">•••</button>')
bind('moreMetal',()=>{show('<h2>Metal finish</h2>'+metals.map((m,i)=>'<button class="wide secondary" id="m'+i+'">'+m.name+'</button>').join(''));metals.forEach((m,i)=>bind('m'+i,()=>{viewer.setMetal(m.id);metal=m.id;colors();close()}))})
swatches('gemGrid',stones.slice(0,6),id=>{$('stone').value=id;updateStone()})
for(const id of ['stone','cut','width'])$(id).onchange=updateStone
function selected(gem){
 placing=false
 const info=gem?.userData
 if(info){
  $('stone').value=info.stone;$('cut').value=info.cut;$('width').value=Number(info.widthMM.toFixed(2))
 }
 $('place').hidden=!!gem
 $('place').innerHTML=icon('Plus')+'Place stone'
 $('settingName').textContent=info?stones.find(s=>s.id===info.stone)?.name+' · '+Number(info.widthMM.toFixed(2))+' mm':'No stone selected'
 for(const id of ['move','remove','turnL','turnR','down','up'])$(id).disabled=!gem
 $('socket').checked=!!info?.socket
 $('socket').disabled=!gem||!!viewer.getModel().userData.sample
 colors()
 if(!$('inspect').hidden)metrics()
}
function tab(id){
 all('[data-tab]',b=>{const active=id===b.dataset.tab;b.setAttribute('aria-pressed',active);$(b.dataset.tab).hidden=!active})
 $('controls').scrollTop=0
 if(id==='inspect')metrics()
}
all('[data-tab]',b=>b.onclick=()=>tab(b.dataset.tab))
function present(group,record){
 close();current=record;metal=null
 group.traverse(o=>{if(!metal&&o.userData.metal)metal=o.userData.metal})
 metal=metal||'yellow-gold'
 $('name').textContent=record.title;$('kind').textContent=record.kind
 $('stone').value='diamond';$('cut').value='round';$('width').value=3
 if(wire)$('wire').click()
 viewer.setModel(group);tab('finish')
 window.scrollTo(0,0)
}
const sample=()=>present(createSample(),{title:'Solitaire ring',kind:'Sample model'})
function metrics(){
 const group=viewer.getModel(),d=current.d
 const size=new Box3().setFromObject(group,true).getSize(new Vector3())
 let faces=0,count=0,detail
 group.traverse(o=>{if(o.isMesh){faces+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;if(o.userData.type==='gem')count++;else if(o.geometry.attributes.color)detail=o.userData.detail!==false}})
 const rows=[['Geometry',d?.method||'Parametric model'],['Bounds · mm',size.toArray().map(n=>n.toFixed(2)).join(' × ')],['Triangles',faces.toLocaleString('en-US')],['Editable stones',count]]
 if(d?.ratio)rows.push(['Views used',d.framesUsed],['Scale',d.scaleSource],['Inner / outer',Math.round(d.ratio*100)+'%'],['Height / outer',Math.round(d.heightRatio*100)+'%'],['Pattern repeats',d.repeat])
 else if(d)rows.push(['Views used',d.framesUsed],['Scale',d.scaleSource],['Grid spacing',d.voxelMM.toFixed(3)+' mm'],['Contour overlap',d.detail?Math.round(d.detail.silhouetteIoU*100)+'%':'Unavailable'])
 $('metrics').innerHTML=rows.map(([k,v])=>'<div class="metric"><span>'+escape(k)+'</span><b>'+escape(v)+'</b></div>').join('')+(detail===undefined?'':'<label class="line"><input type="checkbox" id="detail" '+(detail?'checked':'')+'>Observed surface contrast</label>')
 if(d){
  const strength=group.children.find(o=>o.userData.type==='metal')?.userData.finishStrength??1
  $('metrics').insertAdjacentHTML('beforeend','<label for="polish">Polished shading</label><input id="polish" type="range" min="0" max="100" value="'+Math.round(strength*100)+'"><p class="small">Changes reflections without moving any vertices.</p>')
  $('polish').oninput=()=>viewer.setFinish(Number($('polish').value)/100)
 }
 if($('detail'))$('detail').onchange=()=>viewer.setDetail($('detail').checked)
 $('warnings').textContent=[current.review,current.plan?.reason,...(d?.warnings||['Procedural reference piece. Gemstone colors and cuts are visual presets.'])].filter(Boolean).join(' ')
 $('sources').hidden=$('review').hidden=!current.photos?.length
}
bind('sources',()=>{
 show('<h2>Reference views</h2><img id="sourceImg" alt="Selected capture"><label id="frameLabel" for="frames"></label><input type="range" min="0" max="'+(current.photos.length-1)+'" id="frames" value="0"><button class="secondary wide" id="frameSave">Download view</button>')
 const sync=()=>{const i=Number($('frames').value);$('sourceImg').src=current.photos[i];$('frameLabel').textContent='View '+(i+1)+' of '+current.photos.length}
 $('frames').oninput=sync;sync()
 bind('frameSave',()=>download($('sourceImg').src,'reference-'+$('frames').value+'.jpg'))
})
bind('review',()=>{
 show('<h2>Inspect with Astra</h2><p>Send the current render and five reference views to OpenAI. API usage is charged to the studio owner.</p><label>Studio pass<input type="password" autocomplete="off" id="inspectKey"></label><button class="primary wide" id="runReview">Review model</button>')
 $('inspectKey').value=sessionStorage.pass||''
 bind('runReview',()=>{sessionStorage.pass=$('inspectKey').value.trim();return inspect(current,viewer)})
})
bind('save',()=>{
 show('<h2>Save to library</h2><p>The model and its reference views stay in this browser. Export a copy before clearing site data.</p><label>Piece name<input maxlength="48" id="saveName"></label><button id="saveNow" class="primary wide">Save model</button>')
 $('saveName').value=current.title
 bind('saveNow',async()=>{
  current.title=$('saveName').value.trim()||'Untitled piece'
  $('saveNow').disabled=true
  await save(current,viewer)
  $('name').textContent=current.title;close();toast('Saved on this device')
 })
})
bind('library',async()=>{
 const entries=await list()
 show('<h2>Library</h2><p>Saved on this device</p>'+entries.map((o,i)=>'<div class="libraryRow"><button id="load'+i+'"><img id="thumb'+i+'" alt="">'+escape(o.title)+'</button><button id="delete'+i+'" title="Delete model" aria-label="Delete model">'+icon('Trash2')+'</button></div>').join('')+'<button id="sample" class="wide secondary">Open sample ring</button>')
 $('sample').insertAdjacentHTML('beforebegin','<input type="file" id="modelFile" accept=".glb,model/gltf-binary" hidden><button class="wide primary" id="openGlb">Import Artefax GLB</button>')
 bind('openGlb',()=>$('modelFile').click())
 $('modelFile').onchange=async()=>{
  const f=$('modelFile').files[0]
  if(!f)return
  try{
   if(f.size>64*1024*1024)throw Error('Choose an Artefax GLB under 64 MB.')
   const glb=await f.arrayBuffer()
   const view=new DataView(glb),len=view.getUint32(12,true)
   if(view.getUint32(0,true)!==0x46546c67||len>8*1024*1024)throw Error('Choose a GLB exported by Artefax.')
   const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,len)))
   if(!doc.nodes?.some(n=>n.extras?.artefax)||doc.images?.length||doc.buffers?.some(b=>b.uri)||doc.textures?.length||doc.nodes.length>4096||doc.accessors?.some(a=>a.count>6000000))throw Error('Choose a self-contained Artefax studio GLB.')
   present(await importGLB(glb),{title:f.name.replace(/\.glb$/i,''),kind:'Imported model'})
  }catch(e){fail(e)}
 }
 bind('sample',sample)
 entries.forEach((o,i)=>{
  $('thumb'+i).src=o.thumb
  bind('load'+i,async()=>{const {thumb,glb,...record}=o;present(await importGLB(glb),record)})
  bind('delete'+i,async()=>{if(confirm('Delete this saved copy from this device?')){await remove(o.id);$('library').click()}})
 })
})
function place(move=false){
 if(placing){viewer.cancelPlace();selected(viewer.getSelection());return}
 if(move)viewer.moveStone();else viewer.placeStone(stoneConfig())
 placing=true;tab('finish');$('place').hidden=false;$('place').textContent='Cancel placement'
 $('stage').scrollIntoView({block:'nearest'})
 toast('Tap the metal where the stone should sit')
}
bind('place',()=>place());bind('add',()=>place());bind('move',()=>place(true));bind('remove',()=>viewer.removeStone())
bind('turnL',()=>viewer.rotateStone(-15));bind('turnR',()=>viewer.rotateStone(15));bind('down',()=>viewer.liftStone(-.15));bind('up',()=>viewer.liftStone(.15))
$('socket').onchange=()=>viewer.setSocket($('socket').checked)
bind('new',()=>openCapture((frames,options)=>startPipeline(frames,options,present)))
bind('minus',()=>viewer.zoom(.8));bind('plus',()=>viewer.zoom(1.25));bind('reset',()=>viewer.reset());bind('focus',()=>viewer.focus())
bind('wire',()=>{wire=!wire;viewer.setWireframe(wire);$('wire').setAttribute('aria-pressed',wire)})
bind('expand',()=>{const full=$('stage').classList.toggle('expanded');$('expand').innerHTML=icon(full?'Shrink':'Expand');$('expand').setAttribute('aria-label',full?'Exit expanded view':'Expand viewer');requestAnimationFrame(()=>viewer.reset())})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('modal').open){if(placing)place();else if($('stage').classList.contains('expanded'))$('expand').click()}})
bind('export',()=>{
 const file=current.title.replace(/[^a-zA-Z0-9_-]/g,'-')
 show('<h2>Export model</h2><p>GLB keeps the metal and stones separate. Refraction depends on the receiving viewer.</p><button id="glb" class="primary wide">'+icon('Box')+'Download GLB</button><button id="png" class="secondary wide">'+icon('Image')+'Save transparent PNG</button>'+(current.d?'<button id="json" class="secondary wide">Download scan report</button>':''))
 bind('glb',async()=>download(await viewer.exportGLB(),file+'.glb','model/gltf-binary'))
 bind('png',()=>download(viewer.snapshot(),file+'.png'))
 if(current.d)bind('json',()=>download(JSON.stringify({capture:current.d,plan:current.plan,review:current.review},null,2),file+'.json','application/json'))
})
bind('render',()=>renderDialog(viewer,present,current))
bind('help',()=>{
 show('<h2>Studio guide</h2><p>Start a new scan with your camera or an orbit video. For small jewelry, print the <a href="/capture-card.pdf" target="_blank">calibration card</a> at actual size. Use diffuse light.</p><p>Drag to turn, pinch to zoom and double-tap to inspect. Tap any stone to edit its material, cut or width.</p><p>On iPhone, use Share → Add to Home Screen in Safari. On Android, choose Install app in Chrome.</p><p>Camera frames stay on your device unless you opt into Astra review. Blender uses your paired desktop or a private worker.</p><p>'+ (sessionStorage.pass?'Studio pass loaded.':'Astra needs a private studio pass.')+' '+(sessionStorage.pair?'Desktop pairing saved for this tab.':'')+'</p><button class="wide secondary" id="forget">Clear studio pass and pairing</button><a class="wide button" href="https://github.com/julesrumeautennis-cmd/3D-scan-PWA" target="_blank" rel="noreferrer">Open source on GitHub '+icon('ArrowUpRight')+'</a>')
 bind('forget',()=>{sessionStorage.removeItem('pair');sessionStorage.removeItem('pass');close();toast('Pairing cleared')})
})
try{viewer=createViewer($('viewport'));viewer.onSelect=selected;sample();if(sessionStorage.pair)toast('Desktop pairing loaded')}catch(e){console.error(e);fail('The viewer needs WebGL 2. Enable hardware acceleration and reload the studio.')}

