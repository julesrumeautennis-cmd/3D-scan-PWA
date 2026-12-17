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
export function applyPlan(group,plan,projection,imageWidth,imageHeight){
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
  const gem=createGem({...s,widthMM})
  gem.position.copy(hit.point)
  gem.quaternion.setFromUnitVectors(axis,hit.normal)
  gem.userData.suggested=true
  group.add(gem);placed.push(gem)
 }
 return placed.length
}
