function transaction(method,arg){
 return new Promise((resolve,reject)=>{
  const db=indexedDB.open('artefax-jewelry',1)
  db.onupgradeneeded=()=>db.result.createObjectStore('pieces',{keyPath:'id'})
  db.onerror=()=>reject(db.error)
  db.onsuccess=()=>{
   const t=db.result.transaction('pieces',method==='getAll'?'readonly':'readwrite')
   const query=t.objectStore('pieces')[method](arg)
   t.oncomplete=()=>{db.result.close();resolve(query.result)}
   t.onabort=()=>reject(t.error)
  }
 })
}
export const list=async()=> (await transaction('getAll')).sort((a,b)=>b.updated-a.updated)
export const remove=id=>transaction('delete',id)
export async function save(current,viewer){
 const img=new Image()
 img.src=viewer.snapshot()
 await img.decode()
 const c=document.createElement('canvas');c.width=c.height=160
 const ratio=160/Math.max(img.width,img.height)
 c.getContext('2d').drawImage(img,(160-img.width*ratio)/2,(160-img.height*ratio)/2,img.width*ratio,img.height*ratio)
 const id=current.id||crypto.randomUUID()
 await transaction('put',{...current,id,updated:Date.now(),thumb:c.toDataURL(),glb:await viewer.exportGLB()})
 current.id=id
}
