import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {applySockets,createGem,createSample,cuts,encodeGLB,importGLB,metals,metalMaterial,stones} from '../src/jewels.js'

test('catalog entries are unique and all materials have plausible rendering constants',()=>{
  assert.ok(stones.length>=90)
  assert.ok(cuts.length>=16)
  for(const catalog of [stones,metals,cuts]){
    assert.equal(new Set(catalog.map(x=>x.id)).size,catalog.length)
    for(const entry of catalog) assert.match(entry.id,/^[a-z0-9-]+$/)
  }
  for(const s of stones) {
    assert.ok(s.ior>1.3 && s.ior<3)
    assert.match(s.color,/^#[0-9a-f]{6}$/)
    const gem=createGem({stone:s.id})
    assert.equal(gem.material.ior,s.ior)
    assert.equal(gem.userData.stone,s.id)
  }
  assert.equal(createGem().material.ior,2.417)
  assert.equal(createGem({stone:'emerald'}).material.ior,1.58)
})

test('round brilliant has 57 facets, girdle excluded, and closed outward topology',()=>{
  const g=createGem().geometry
  assert.equal(g.userData.facets,57)
  const {position,normal}=g.attributes
  const edges=new Map()
  const vertex=i=>new T.Vector3().fromBufferAttribute(position,i)
  const key=a=>a.toArray().map(v=>Math.round(v*1e5)).join(',')
  for(let i=0;i<position.count;i+=3){
    const n=new T.Vector3().fromBufferAttribute(normal,i)
    assert.ok(n.dot(vertex(i))>0)
    for(let j=0;j<3;j++){
      const a=key(vertex(i+j)),b=key(vertex(i+(j+1)%3))
      assert.notEqual(a,b)
      const id=[a,b].sort().join('/')
      if(!edges.has(id)) edges.set(id,[])
      edges.get(id).push(a)
    }
  }
  for(const [a,b,...rest] of edges.values()){
    assert.ok(a && b && a!==b && !rest.length)
  }
})
test('all named cuts preserve requested width and their own ratio',()=>{
  for(const cut of cuts){
    const g=createGem({widthMM:5,cut:cut.id}).geometry
    const bounds=g.boundingBox.getSize(new T.Vector3())
    assert.ok(Math.abs(bounds.x-5)<1e-4,cut.id)
    assert.ok(Math.abs(bounds.z-cut.ratio*5)<1e-4,cut.id)
    assert.ok(g.attributes.normal.array.every(Number.isFinite),cut.id)
    assert.ok(bounds.y>0)
  }
})
test('sample GLB stores SI scale, IOR and independent geometry and reopens in mm',async()=>{
  const sample=createSample()
  const glb=await encodeGLB(sample)
  const view=new DataView(glb)
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(glb,20,view.getUint32(12,true))))
  assert.equal(view.getUint32(0,true),0x46546c67)
  assert.equal(json.nodes.filter(n=>n.extras?.type==='gem').length,13)
  assert.ok(json.materials.find(m=>m.extensions?.KHR_materials_ior?.ior===2.417))
  const base=json.nodes.find(n=>n.extras?.artefax)
  assert.deepEqual(base.scale||[0,5,10].map(i=>base.matrix[i]),[.001,.001,.001])
  const restored=await importGLB(glb)
  assert.equal(restored.children.find(o=>o.userData.center).userData.widthMM,7)
  const before=new T.Box3().setFromObject(sample,true).getSize(new T.Vector3())
  const after=new T.Box3().setFromObject(restored,true).getSize(new T.Vector3())
  assert.ok(before.distanceTo(after)<1e-4)
  const flat=new T.Box3().setFromObject(createSample({flat:true}),true)
  assert.ok(Math.abs(flat.min.y)<1e-5)
})
test('scan socket is localized and can be restored after saving and reopening',async()=>{
  const group=new T.Group()
  const g=new T.PlaneGeometry(14,14,24,24).rotateX(-Math.PI/2)
  const colors=new Float32Array(g.attributes.position.count*3).fill(.87)
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  const original=g.attributes.position.array.slice()
  const scan=new T.Mesh(g,metalMaterial('platinum'))
  scan.userData.detail=false
  const gem=createGem({stone:'ruby',cut:'oval',widthMM:4})
  gem.userData.socket=true
  group.add(scan,gem)
  applySockets(group)
  assert.notDeepEqual(g.attributes.position.array,original)
  assert.equal(g.attributes.position.array[1],original[1])
  const first=g.attributes.position.array.slice()
  applySockets(group)
  assert.deepEqual(g.attributes.position.array,first)
  const reloaded=await importGLB(await encodeGLB(group))
  const saved=reloaded.children.find(o=>o.userData.type==='metal')
  assert.deepEqual(saved.geometry.attributes.color.array,colors)
  assert.equal(saved.userData.detail,false)
  const stone=reloaded.children.find(o=>o.userData.type==='gem')
  assert.equal(stone.userData.socket,true)
  stone.removeFromParent()
  applySockets(reloaded)
  assert.deepEqual(saved.geometry.attributes.position.array,original)
})
