import {Plus,X,ChevronDown,Minus,Box,Expand,Shrink,Focus,Rotate3d,ScanLine,Camera,Upload,Video,CircleHelp,Download,Gem,Aperture,Scan,Share,ArrowLeft,Check,Trash2,Move,Settings2,Save,FolderOpen,Image,ScanEye,Cuboid,Crosshair,RefreshCw,ArrowUpRight,Smartphone,Monitor,SlidersHorizontal,Layers} from 'lucide'
const icons={Plus,X,ChevronDown,Minus,Box,Expand,Shrink,Focus,Rotate3d,ScanLine,Camera,Upload,Video,CircleHelp,Download,Gem,Aperture,Scan,Share,ArrowLeft,Check,Trash2,Move,Settings2,Save,FolderOpen,Image,ScanEye,Cuboid,Crosshair,RefreshCw,ArrowUpRight,Smartphone,Monitor,SlidersHorizontal,Layers}
export const $=id=>document.getElementById(id)
export const icon=name=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icons[name].map(([tag,attr])=>'<'+tag+' '+Object.entries(attr).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</svg>'
function decorate(){document.querySelectorAll('i[data-i]').forEach(i=>i.outerHTML=icon(i.dataset.i))}
decorate()
let timer,cleanup
export function toast(message){clearTimeout(timer);$('toast').textContent=message;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,4200)}
export const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function show(html,dispose){
 cleanup?.(); cleanup=dispose
 const m=$('modal');$('sheet').innerHTML=html;decorate()
 if(!m.open)m.showModal()
 m.scrollTop=0
}
export function close(){cleanup?.();cleanup=null;$('modal').close();$('sheet').replaceChildren()}
$('modal').oncancel=e=>{e.preventDefault();close()}
document.querySelector('.close').onclick=close
export function fail(e){show('<h2>One more step</h2><p role="alert">'+escape(e.message||e)+'</p><button id="ok" class="primary wide">Back to studio</button>');$('ok').onclick=close}
export function bind(id,fn){$(id).onclick=async e=>{try{await fn(e)}catch(err){if(err.name!=='AbortError') fail(err)}}}
export function download(data,name,type='application/octet-stream'){
 const a=document.createElement('a')
 a.download=name
 a.href=typeof data==='string'&&data.startsWith('data:image/')?data:URL.createObjectURL(new Blob([data],{type}))
 document.body.append(a);a.click();a.remove()
 if(a.href.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
export function busy(title,cancel){
 show('<h2>'+escape(title)+'</h2><p id="status" role="status"></p><progress max="1"></progress>',cancel)
 const bar=document.querySelector('progress'),status=$('status')
 return (fraction,text)=>{status.textContent=text;if(fraction===null)bar.removeAttribute('value');else bar.value=fraction}
}
