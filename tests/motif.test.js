import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bandGeometry,perimeter,readRelief} from '../src/band.js'
function model(count){
 const frames=[],views=[],overhead=[]
 for(let i=0;i<6;i++){
  const width=280,height=280,cx=140,cy=140,radius=103,frontY=183,faceHeightPx=44
  const data=new Uint8ClampedArray(width*height*4)
  const elevation=i?0.5:Math.PI/2
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const dx=x-cx,dy=y-cy
   const a=Math.asin(Math.max(-1,Math.min(1,dx/(radius*1.045))))
   const row=(y-frontY-radius*Math.sin(elevation)*(Math.cos(a)-1)*1.05)/faceHeightPx
   const pattern=i?Math.cos(a*count+i*.38)*Math.cos(4*row):Math.cos(count*Math.atan2(dx,dy))
   const c=Math.round(95+80*pattern)
   data.set([c,c,c,255],(y*width+x)*4)
  }
  frames.push({image:{width,height,data}})
  ;(i?views:overhead).push({frameIndex:i,cx,cy,radius,elevation,frontY,faceHeightPx,tilt:0})
 }
 return {frames,views,overhead}
}
test('the signal determines repeat count and the app returns a closed mesh',()=>{
 for(const n of [8,11,14]){
  const fit=model(n)
  assert.equal(perimeter(fit.frames,fit.overhead)[0].n,n)
  const relief=readRelief(fit.frames,fit)
  assert.equal(relief.count,n)
  const g=bandGeometry(23,18.2,6.5,relief)
  const edges=new Map(),ix=g.index.array
  for(let i=0;i<ix.length;i++){
   const a=ix[i],b=ix[i%3===2?i-2:i+1]
   const key=Math.min(a,b)*100000+Math.max(a,b)
   edges.set(key,(edges.get(key)||0)+1)
  }
  assert.ok(Array.from(edges.values()).every(v=>v===2))
  assert.equal(g.boundingBox.max.y,3.25)
  assert.ok(g.attributes.normal.array.every(Number.isFinite))
 }
})
