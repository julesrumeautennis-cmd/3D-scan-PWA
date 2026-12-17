import {Vector3,Raycaster,DoubleSide} from 'three'
import {createGem,metalMaterial} from './jewels.js'
const axis=new Vector3(0,1,0)
// A pixel defines two planes in model coordinates. Their intersection is
// its viewing ray. A front surface hit, never a guessed center depth, seats a gem.
export function findSeat(mesh,projection,x,y){
 const {matrix:m,azimuth:a,elevation:e}=projection
 function plane(i,q){
  const v=new Vector3(m[i]-q*m[8],m[i+1]-q*m[9],m[i+2]-q*m[10])
  return {v,d:q*m[11]-m[i+3]}
 }
 const u=plane(0,x),v=plane(4,y),dir=new Vector3().crossVectors(u.v,v.v)
 const len=dir.lengthSq()
 if(len<1e-15)return
 const origin=new Vector3().crossVectors(v.v,dir).multiplyScalar(u.d)
   .addScaledVector(new Vector3().crossVectors(dir,u.v),v.d).divideScalar(len)
 const view=new Vector3(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e))
 dir.normalize()
 if(dir.dot(view)>0)dir.negate()
 const ray=new Raycaster(origin.addScaledVector(dir,-2000),dir)
 const side=mesh.material.side
 mesh.material.side=DoubleSide
 const hit=ray.intersectObject(mesh,false)[0]
 mesh.material.side=side
 if(!hit)return
 const p=hit.point,n=(hit.normal||hit.face.normal).clone().normalize()
 if(n.dot(dir)>0)n.negate()
 const depth=m[8]*p.x+m[9]*p.y+m[10]*p.z+m[11]
 return {point:p,normal:n,pxPerMM:Math.max(u.v.length(),v.v.length())/Math.abs(depth)}
}
export function applyPlan(group,plan,projection,imageWidth,imageHeight,fit){
 const mesh=group.children.find(o=>o.userData.type==='metal')
 const placed=[]
 if(!mesh||!projection)return 0
 mesh.material=metalMaterial(plan.metal)
 Object.assign(mesh.userData,mesh.material.userData)
 for(const s of plan.stones){
  if(s.confidence<.78)continue
  const hit=findSeat(mesh,projection,s.x*imageWidth,s.y*imageHeight)
  if(!hit)continue
  const widthMM=s.width*imageWidth/hit.pxPerMM
  if(!(widthMM>=.35&&widthMM<=22)||placed.some(p=>p.position.distanceTo(hit.point)<.38*(p.userData.widthMM+widthMM)))continue
  if(fit && hit.point.distanceTo(fit.center)<fit.width*.52 && widthMM>fit.width*.57 && widthMM<fit.width*1.48){
   placed.push(suggestCenter(group,fit,s))
   continue
  }
  const gem=createGem({...s,widthMM})
  gem.position.copy(hit.point)
  gem.quaternion.setFromUnitVectors(axis,hit.normal)
  gem.userData.suggested=true
  group.add(gem);placed.push(gem)
 }
 return placed.length
}

import {bandProfile} from './finish.js'
import {applySockets} from './jewels.js'
const up=new Vector3(0,1,0)
// Estimate the dominant setting from a flat ring. Reject bands without
// a single compact head and specimens without a stable inner envelope.
export function crownFit(geometry){
 const pos=geometry.attributes.position
 const band=bandProfile(pos.array)
 if(!band)return null
 const {cx,cz,profile}=band
 const middle=a=>a.sort((a,b)=>a-b)[a.length>>1]
 const radius=middle(profile.map(p=>p[0]+p[2]))
 const gauge=middle(profile.map(p=>2*p[3]))
 const points=Array.from({length:pos.count},(_,i)=>new Vector3(pos.getX(i)-cx,pos.getY(i),pos.getZ(i)-cz))
 const head=points.filter(p=>Math.hypot(p.x,p.z)>radius*1.12)
 if(head.length<70||head.length>points.length*.60)return null
 const dir=head.reduce((v,p)=>v.add(new Vector3(p.x,0,p.z).normalize()),new Vector3())
 if(dir.length()<.9*head.length)return null
 dir.normalize()
 const side=new Vector3(-dir.z,0,dir.x)
 const edges=head.map(p=>p.dot(dir)).sort((a,b)=>b-a)
 const end=edges[Math.floor(.02*head.length)]
 if(end<radius*1.2||end>radius*2.1)return null
 const top=head.filter(p=>p.dot(dir)>end-(end-radius)*.63)
 if(top.length<50)return null
 function range(key){
  const values=top.map(key).sort((a,b)=>a-b)
  const min=values[Math.floor(.015*values.length)],max=values[Math.floor(.985*values.length)]
  return {mid:(min+max)/2,width:max-min}
 }
 const lateral=range(p=>p.dot(side)),vertical=range(p=>p.y)
 const width=Math.min(vertical.width,lateral.width)
 const ratio=Math.max(vertical.width,lateral.width)/width
 if(width<gauge*1.28||ratio>1.45||width>radius*1.3||width<1)return null
 const center=new Vector3(cx,vertical.mid,cz).addScaledVector(dir,end-width*.12).addScaledVector(side,lateral.mid)
 return {center,dir,width,ratio,azimuth:Math.atan2(dir.x,dir.z),vertical:vertical.width>=lateral.width}
}
export function suggestCenter(group,fit,options={}){
 if(!fit)return
 const gem=createGem({stone:options.stone||'diamond',cut:options.cut||(fit.ratio<1.14?'round':'oval'),widthMM:fit.width})
 gem.position.copy(fit.center)
 gem.quaternion.setFromUnitVectors(up,fit.dir)
 if(!fit.vertical)gem.rotateY(Math.PI/2)
 gem.userData.socket=true
 gem.userData.center=true
 gem.userData.suggested=true
 group.add(gem)
 applySockets(group)
 return gem
}
export function rankReferences(d,fit){
 const selected=[]
 const pool=[...d.projections]
 const offsets=[0,1,-1,Math.PI,Math.PI/2]
 for(let i=0;i<5&&pool.length;i++){
  const angle=(fit?.azimuth??pool[0].azimuth)+offsets[i]
  const score=p=>Math.cos(p.azimuth-angle)-.8*Math.abs(p.elevation-(i===0 && fit ? .38 : i===0||i>=3 ? 1.1 : .7))
  pool.sort((a,b)=>score(b)-score(a))
  selected.push(pool.shift().frameIndex)
 }
 return selected
}
