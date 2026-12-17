import {finishGeometry} from './finish.js'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {gemGeometry} from './gems-geometry.js'
import {stones,cuts,metals} from './gems.js'
export {stones,cuts,metals}
const up=new T.Vector3(0,1,0), tau=2*Math.PI
const vector=(x,y,z)=>new T.Vector3(x,y,z)
const find=(list,id)=>list.find(c=>c.id===id)||list[0]
export function metalMaterial(id='yellow-gold') {
  const spec=find(metals,id)
  const m=new T.MeshStandardMaterial({color:spec.color,roughness:spec.roughness,metalness:1})
  m.name='Metal | '+spec.name
  m.userData={type:'metal',metal:spec.id}
  return m
}
function gemMaterial(spec,width) {
  const clear=spec.finish==='transparent'
  const pearl=spec.finish==='pearl'
  const m=new T.MeshPhysicalMaterial({
    color:spec.color, roughness:clear?.045:pearl?.24:.2,
    ior:spec.ior, transmission:clear?.94:spec.finish==='translucent'?.3:0,
    thickness:width*.00045, attenuationDistance:width*.00067, attenuationColor:spec.color,
    clearcoat:clear?0:.6, clearcoatRoughness:.14, iridescence:pearl?.38:0,
    dispersion:clear?.06:0,
  })
  m.name='Gem | '+spec.name
  return m
}
export function createGem({stone='diamond',cut='round',widthMM=6.5,ratio}={}) {
  const spec=find(stones,stone), shape=find(cuts,cut)
  const width=T.MathUtils.clamp(Number(widthMM)||6.5,.1,100)
  const aspect=T.MathUtils.clamp(Number(ratio)||shape.ratio,.25,5)
  const mesh=new T.Mesh(gemGeometry(shape.id,width,aspect),gemMaterial(spec,width))
  mesh.name=spec.name+' · '+shape.name
  mesh.userData={type:'gem',stone:spec.id,cut:shape.id,widthMM:width,ratio:aspect,ior:spec.ior,color:spec.color,finish:spec.finish}
  return mesh
}
function shank() {
  const vertices=[],indices=[]
  const n=192,m=32
  for(let i=0;i<n;i++) {
    const a=tau*i/n
    const u=Math.min(a,tau-a)
    const shoulder=Math.exp(-((u-.25)**2)/.061)
    const width=1.01+.2*Math.cos(a)+.09*shoulder
    const height=.79+.22*shoulder
    const center=8.65+height
    for(let j=0;j<m;j++){
      const theta=tau*j/m
      const rounded=x=>Math.sign(x)*Math.abs(x)**.79
      const r=center+height*rounded(Math.cos(theta))
      vertices.push(Math.sin(a)*r,Math.cos(a)*r,width*rounded(Math.sin(theta)))
      const l=i*m+j,b=((i+1)%n)*m+j,c=((i+1)%n)*m+(j+1)%m,d=i*m+(j+1)%m
      indices.push(l,d,b,d,c,b)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}
function fitSetting(group,gem,metal) {
  // Author the demonstration setting around the edited center-stone profile,
  // including fancy outlines. User scans never receive a synthetic prong.
  for(const child of [...group.children]) if(child.userData.setting) {
    group.remove(child)
    child.geometry.dispose()
  }
  function add(name,geom){
    const item=new T.Mesh(geom,metal)
    item.name=name
    item.userData={...metal.userData,setting:true}
    group.add(item)
    return item
  }
  function rail(name,points,radius) {
    add(name,new T.TubeGeometry(new T.CatmullRomCurve3(points),32,radius,12,false))
    const cap=add(name+' · end',new T.SphereGeometry(radius,16,12))
    cap.position.copy(points.at(-1))
  }
  const {widthMM:w,ratio:a}=gem.userData
  const bounds=gem.geometry.boundingBox
  const y=10.17-bounds.min.y, h=bounds.max.y, k=Math.min(w/7,1.45)
  gem.position.y=y
  const gallery=add('Gallery rail', new T.TorusGeometry(w*.435,.18*k,12,72))
  gallery.rotation.x=Math.PI/2
  gallery.position.y=y-.105*w
  gallery.scale.y=a
  const base=add('Lower gallery',new T.TorusGeometry(1.41*k,.24*k,12,72))
  base.rotation.x=Math.PI/2
  base.position.y=10.46
  const ref=new T.Mesh(gem.geometry,metal)
  for(let i=0;i<4;i++){
    const theta=tau*(i+.5)/4
    const dir=vector(Math.cos(theta),0,Math.sin(theta)*a).normalize()
    const start=dir.clone().multiplyScalar(4*w*a+4*w)
    const ray=new T.Raycaster(start,dir.clone().negate())
    const profile=ray.intersectObject(ref)[0]?.point.length()||w*.5
    const point=(r,height)=>dir.clone().multiplyScalar(r).setY(height)
    rail('Claw '+(i+1),[
      point(.78*k,9.88),point(1.5*k,10.46),point(profile*.92,y-.105*w),
      point(profile+.04*k,y),point(profile-.05*k,y+.25*h),point(profile-.31*k,y+.39*h),
    ],.285*k)
  }
  for(const sign of [-1,1]) for(const s of [-1,1]){
    const endpoint=vector(sign*w*.411,y-.105*w,s*.14*w*a)
    const foot=vector(sign*6.9,6.7,s*.55)
    const mid=foot.clone().lerp(endpoint,.46)
    mid.y+=.44*k
    rail('Cathedral shoulder',[foot,mid,endpoint],.315*k)
  }
}

export function createSample({flat=false}={}) {
  const group=new T.Group()
  group.name='Solitaire · 17.3 mm'
  group.userData={sample:true,innerDiameterMM:17.3}
  const gold=metalMaterial()
  function mount(name,geometry) {
    const item=new T.Mesh(geometry,gold)
    item.name=name
    item.userData={...gold.userData}
    group.add(item)
    return item
  }
  const bead=new T.SphereGeometry(1,16,12)
  function tip(name,v,r) {
    const cap=mount(name,bead)
    cap.scale.setScalar(r)
    cap.position.copy(v)
  }
  mount('Comfort-fit shank',shank())
  const center=createGem({widthMM:7})
  center.name='Center · round brilliant'
  center.position.y=13.37
  center.userData.center=true
  group.add(center)
  fitSetting(group,center,gold)
  for (const sign of [-1,1]) {
    for(let i=0;i<6;i++) {
      const a=sign*(.585+i*.128)
      const v=vector(Math.sin(a),Math.cos(a),0)
      const point=createGem({widthMM:1.13})
      point.position.copy(v).multiplyScalar(10.23+.054*(i===0))
      point.quaternion.setFromUnitVectors(up,v)
      point.name='Pavé '+(sign===1?'R':'L')+(i+1)
      group.add(point)
      for(const s of [-1,1]) tip('Pavé bead',v.clone().multiplyScalar(10.23).add(vector(0,0,.579*s)),.126)
    }
  }
  if(flat){
    group.rotation.x=-Math.PI/2
    group.position.y=-new T.Box3().setFromObject(group,true).min.y
  }
  return group
}

// The editing scene uses mm. glTF coordinates are metres. Keep the scale
// on a single node so that separate gems stay editable after export.
export async function encodeGLB(group) {
  const root=new T.Group()
  root.name='Artefax'
  root.userData={artefax:1,units:'mm'}
  root.scale.setScalar(.001)
  const model=group.clone(true)
  model.traverse(o=>{
    if (!o.isMesh) return
    if(o.userData.type==='gem') {
      o.material=gemMaterial(find(stones,o.userData.stone),o.userData.widthMM)
    } else {
      const metal=o.material?.userData?.metal||o.userData.metal||'yellow-gold'
      o.userData={...o.userData,type:'metal',metal}
      o.material=metalMaterial(metal)
      if(o.geometry.attributes.color && o.userData.detail===false) {
        o.geometry=o.geometry.clone()
        o.geometry.setAttribute('_tone',o.geometry.attributes.color)
        o.geometry.deleteAttribute('color')
      } else o.material.vertexColors=Boolean(o.geometry.attributes.color)
    }
  })
  root.add(model)
  // Three's binary exporter uses FileReader, which is absent in Node.
  if(typeof globalThis.FileReader==='undefined') {
    globalThis.FileReader=class BlobReader {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.()})
      }
    }
  }
  return new GLTFExporter().parseAsync(root,{binary:true,onlyVisible:true})
}
export async function importGLB(data) {
  const loader = new GLTFLoader()
  const {scene}=await loader.parseAsync(data,'')
  const root=scene.children[0]
  if(!root?.userData?.artefax) throw new Error('This file has no Artefax measurements.')
  const model=root.children[0]
  model.removeFromParent()
  model.traverse(o=>{
    if(!o.isMesh) return
    o.material.dispose()
    if(o.geometry.attributes._tone) {
      o.geometry.setAttribute('color',o.geometry.attributes._tone)
      o.geometry.deleteAttribute('_tone')
    }
    const {type,stone,widthMM,metal}=o.userData
    o.material=type==='gem'?gemMaterial(find(stones,stone),widthMM):metalMaterial(metal)
  })
  return model
}

import {makeStudio,diamondShader} from './jewels-light.js'

export function applySockets(group) {
  if (!group || group.userData.sample) return
  group.updateWorldMatrix(true,true)
  const active=[]
  group.traverse(o=>{
    if(o.isMesh && o.userData.type==='gem' && o.userData.socket) active.push(o)
  })
  group.traverse(mesh=>{
    if(!mesh.isMesh || mesh.userData.type==='gem') return
    const g=mesh.geometry, pos=g.attributes.position
    // Private vertex attribute survives glTF round trips. Do not accumulate
    // edits: reset the input first, even when a seat moved or was deleted.
    if(!active.length && !g.attributes._unseated) return
    if(!g.attributes._unseated) g.setAttribute('_unseated',pos.clone())
    pos.copyArray(g.attributes._unseated.array)
    for(const stone of active) {
      const local=stone.matrixWorld.clone().invert().multiply(mesh.matrixWorld)
      const back=local.clone().invert(),v=new T.Vector3()
      const {widthMM:w,ratio}=stone.userData
      for(let i=0;i<pos.count;i++){
        v.fromBufferAttribute(pos,i).applyMatrix4(local)
        const radius=Math.hypot(v.x,v.z/ratio)/w
        if(radius>.51 || Math.abs(v.y)>.68*w) continue
        // Seat the visible pavilion, retaining the rim and surrounding prongs.
        const ceiling=(radius*.91-.47)*w
        if(v.y>ceiling){
          v.y=T.MathUtils.lerp(ceiling,v.y,T.MathUtils.smoothstep(radius,.435,.51))
          v.applyMatrix4(back)
          pos.setXYZ(i,v.x,v.y,v.z)
        }
      }
    }
    if(!active.length) g.deleteAttribute('_unseated')
    pos.needsUpdate=true
    finishGeometry(g,mesh.userData.finishStrength??1)
    g.computeBoundingBox()
    g.computeBoundingSphere()
  })
}

export function createViewer(container) {
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(32,1,.025,1000)
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=.87
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1))
  const canvas=renderer.domElement
  canvas.style.cssText='width:100%;height:100%;display:block;touch-action:none;'
  canvas.tabIndex=0
  canvas.setAttribute('aria-label','3D model. Drag or use arrow keys to rotate. Pinch, scroll or press plus and minus to zoom. Double tap a detail to focus. Home resets the view.')
  container.appendChild(canvas)
  const controls=new OrbitControls(camera,canvas)
  controls.enableDamping=false
  controls.zoomSpeed=1.12
  controls.rotateSpeed=.84
  controls.minDistance=.4
  const studio=makeStudio()
  scene.environment=studio
  let model=null,selected=null,armed=null,start=null,wire=false,frame=null,disposed=false,prevTap=null
  const draw=()=>{
    if(frame!==null || disposed) return
    frame=requestAnimationFrame(()=>{frame=null;renderer.render(scene,camera)})
  }
  controls.addEventListener('change',draw)
  const handleSize=()=>{
    const w=Math.max(1,container.clientWidth),h=Math.max(1,container.clientHeight)
    renderer.setSize(w,h,false)
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    draw()
  }
  handleSize()
  const observer=new ResizeObserver(handleSize)
  observer.observe(container)
  function appearance(o) {
    const info=o.userData
    if(info.type==='gem' && info.finish==='transparent' && !['sphere','cabochon'].includes(info.cut)){
      if(!o.material.isShaderMaterial) o.material.dispose()
      o.material=diamondShader(o,studio)
    }
    if(info.type!=='gem' && o.geometry.attributes.color) o.material.vertexColors=info.detail!==false
    o.material.wireframe=wire
  }
  function select(mesh){
    selected=mesh
    api.onSelect?.(selected)
    draw()
  }
  function frameAt(target,distance,dir=camera.position.clone().sub(controls.target)){
    controls.target.copy(target)
    camera.position.copy(target).add(dir.normalize().multiplyScalar(distance))
    controls.update()
    draw()
  }
  function release(group){
    group?.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose()}})
  }
  function coords(e){
    const r=canvas.getBoundingClientRect()
    return new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2)
  }
  const ray=new T.Raycaster()
  canvas.addEventListener('pointerdown',e=>{start=e.isPrimary?{x:e.clientX,y:e.clientY}:null})
  canvas.addEventListener('pointercancel',()=>{start=null})
  canvas.addEventListener('pointerup',e=>{
    const last=start
    start=null
    if(!last || !model || Math.hypot(e.clientX-last.x,e.clientY-last.y)>6) return
    const pointer=coords(e)
    ray.setFromCamera(pointer,camera)
    const hits=ray.intersectObject(model,true)
    if(armed) {
      const hit=hits.find(h=>h.object.userData.type!=='gem')
      if(!hit) return
      const moving=armed.move
      const gem=moving||createGem(armed)
      if(!moving) {appearance(gem);model.add(gem)}
      const parent=gem.parent
      const n=hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld))
      if(n.dot(ray.ray.direction)>0) n.negate()
      const offset=gem.userData.cut==='sphere'?.42:.018
      gem.position.copy(parent.worldToLocal(hit.point.clone().addScaledVector(n,offset*gem.userData.widthMM)))
      n.transformDirection(parent.matrixWorld.clone().invert())
      gem.quaternion.setFromUnitVectors(up,n)
      if(gem.userData.turnDegrees)gem.rotateY(T.MathUtils.degToRad(gem.userData.turnDegrees))
      if(moving) gem.userData.moved=true
      if(gem.userData.socket) applySockets(model)
      api.cancelPlace()
      select(gem)
      prevTap=null
      return
    }
    if(!hits.length){select(null);return}
    const hit=hits[0]
    select(hit.object.userData.type==='gem'?hit.object:null)
    if(prevTap && e.timeStamp-prevTap.t<360 && pointer.distanceTo(prevTap.pointer)<.095) {
      frameAt(hit.point,Math.max(.65,controls.getDistance()*.39))
      prevTap=null
    } else prevTap={t:e.timeStamp,pointer}
  })
  canvas.addEventListener('keydown',e=>{
    if(e.altKey || e.metaKey || e.ctrlKey)return
    if(e.key==='Home') api.reset()
    else if(e.key==='+' || e.key==='=') api.zoom(1.2)
    else if(e.key==='-') api.zoom(1/1.2)
    else if(e.key==='Escape') api.cancelPlace()
    else if(e.key==='Enter') api.focus()
    else if(e.key.startsWith('Arrow')){
      const relative=camera.position.clone().sub(controls.target)
      const orbit=new T.Spherical().setFromVector3(relative)
      const step=Math.PI/24
      orbit.theta+=(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'))*step
      orbit.phi+=(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'))*step
      orbit.makeSafe()
      frameAt(controls.target,orbit.radius,relative.setFromSpherical(orbit))
    } else return
    e.preventDefault()
  })
  canvas.addEventListener('webglcontextrestored',draw)
  const api={
    onSelect:null,
    setModel(group){
      if(model!==group){
        if(model){scene.remove(model);release(model)}
        model=group
        scene.add(group)
        group.traverse(o=>{if(o.isMesh)appearance(o)})
      }
      let first=null
      group.traverse(o=>{if(o.userData.type==='gem' && (!first || o.userData.center))first=o})
      api.cancelPlace()
      api.reset()
      select(first)
    },
    getModel(){return model},
    getSelection(){return selected},
    setWireframe(enabled){
      wire=!!enabled
      model?.traverse(o=>{if(o.isMesh)o.material.wireframe=wire})
      draw()
    },
    setFinish(strength){
      model?.traverse(o=>{
        if(!o.isMesh || o.userData.type==='gem'||model.userData.sample)return
        o.userData.finishStrength=strength
        finishGeometry(o.geometry,strength)
      })
      draw()
    },
    setDetail(enabled){
      model?.traverse(o=>{
        if(!o.isMesh || !o.geometry.attributes.color || o.userData.type==='gem')return
        o.userData.detail=!!enabled
        o.material.vertexColors=!!enabled
        o.material.needsUpdate=true
      })
      draw()
    },
    setMetal(id){
      if(!model)return
      const mat=metalMaterial(id)
      mat.wireframe=wire
      model.traverse(o=>{
        if(o.isMesh && o.userData.type!=='gem'){
          o.material.dispose()
          o.material=o.geometry.attributes.color?mat.clone():mat
          o.material.vertexColors=!!o.geometry.attributes.color && o.userData.detail!==false
          Object.assign(o.userData,mat.userData)
        }
      })
      draw()
    },
    setStone(options={}){
      if(!selected) return
      const info=selected.userData
      const updated={...info,...options}
      if(options.cut && options.cut!==info.cut && !options.ratio) delete updated.ratio
      const fresh=createGem(updated)
      selected.geometry.dispose()
      selected.material.dispose()
      selected.geometry=fresh.geometry
      selected.material=fresh.material
      selected.name=fresh.name
      Object.assign(info,fresh.userData)
      appearance(selected)
      if(model.userData.sample && info.center && !info.moved) {
        const band=model.children.find(o=>o.userData.type==='metal' && !o.userData.setting)
        if (band)fitSetting(model,selected,band.material)
      }
      if(info.socket)applySockets(model)
      select(selected)
    },
    rotateStone(degrees){
      if(!selected || !Number.isFinite(degrees))return false
      selected.rotateY(T.MathUtils.degToRad(degrees))
      selected.userData.turnDegrees=((selected.userData.turnDegrees||0)+degrees)%360
      if(selected.userData.socket) applySockets(model)
      draw()
      return true
    },
    liftStone(mm){
      if(!selected || !Number.isFinite(mm))return false
      selected.translateY(mm)
      selected.userData.moved=true
      if(selected.userData.socket) applySockets(model)
      draw()
      return true
    },
    setSocket(enabled){
      if(!selected || model.userData.sample)return false
      selected.userData.socket=!!enabled
      applySockets(model)
      draw()
      return true
    },
    placeStone(opts={}){armed={...opts};canvas.style.cursor='crosshair'},
    moveStone(){if(!selected) return false;armed={move:selected};canvas.style.cursor='crosshair';return true},
    cancelPlace(){armed=null;canvas.style.cursor='grab'},
    removeStone(){
      if(!selected)return
      api.cancelPlace()
      selected.removeFromParent()
      release(selected)
      if(selected.userData.socket) applySockets(model)
      select(null)
    },
    reset(){
      if(!model) return
      handleSize()
      const bounds=new T.Box3().setFromObject(model,true),target=bounds.getCenter(new T.Vector3())
      const heading=model.userData.inspectionAxis
      const direction=model.userData.sample?vector(.78,.855,1):heading?vector(heading[0]-.54*heading[2],1.1,heading[2]+.54*heading[0]):vector(.5,.98,1)
      const scale=bounds.getSize(new T.Vector3()).length()
      controls.maxDistance=Math.max(scale*10,40)
      frameAt(target,scale*2,direction)
      camera.updateMatrixWorld()
      const basis=new T.Matrix4().extractRotation(camera.matrixWorld).invert()
      const v=new T.Vector3()
      const vfov=Math.tan(camera.fov*Math.PI/360)
      let distance=0
      model.traverse(o=>{
        if(!o.isMesh)return
        const attr=o.geometry.attributes.position
        for(let i=0;i<attr.count;i++){
          v.fromBufferAttribute(attr,i).applyMatrix4(o.matrixWorld).sub(target).applyMatrix4(basis)
          distance=Math.max(distance,v.z+Math.max(Math.abs(v.y),Math.abs(v.x)/camera.aspect)/vfov*1.21)
        }
      })
      frameAt(target,Math.max(1,distance),direction)
    },
    zoom(factor=1.25){frameAt(controls.target,controls.getDistance()/factor)},
    focus(){
      if(!selected){api.zoom(1.7);return}
      frameAt(selected.getWorldPosition(new T.Vector3()),selected.userData.widthMM*3.2)
    },
    snapshot(){renderer.render(scene,camera);return canvas.toDataURL('image/png')},
    exportGLB(){return encodeGLB(model)},
    dispose(){
      disposed=true
      if(frame!==null)cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      release(model)
      studio.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
  return api
}
