import {startPeer,serveRender} from '../src/bridge.js'
const note=document.querySelector('output')
const progress=message=>{note.textContent=message}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function main(){
  const {pair,worker,token}=await (await fetch('/configuration',{headers:{'X-Artefax':'studio'}})).json()
  const request=async(path,data)=>{
    const response=await fetch(worker+path,{
      method:data?'POST':'GET',headers:{Authorization:'Bearer '+token,
        ...(data?{'Content-Type':'model/gltf-binary'}:{})},
      body:data,cache:'no-store',signal:AbortSignal.timeout(45000),
    })
    if(!response.ok) throw Error((await response.json()).error||'Worker unavailable.')
    return response
  }
  async function submit(input,notify){
    const {id}=await (await request('/jobs',input)).json()
    for(;;){
      const job=await (await request('/jobs/'+id)).json()
      if(job.status==='done') break
      if(job.status==='failed') throw Error(job.error)
      const message=job.status==='running'?'Rendering in Blender…':'Waiting for Blender…'
      progress(message)
      await notify(message)
      await pause(1600)
    }
    progress('Returning studio files to your phone…')
    return async name=>(await request('/jobs/'+id+'/'+name)).arrayBuffer()
  }
  const peer=await startPeer(pair.split('.')[0])
  const qr=document.querySelector('img')
  qr.src='/pair.png'
  qr.hidden=false
  let active=0
  peer.on('connection',async conn=>{
    if (active>=3 || conn.serialization!=='raw'){conn.close();return}
    active++
    try {
      await serveRender(conn,pair,submit)
      progress('Render delivered. Ready for another model.')
    } catch(e) {progress(e.message || 'Transfer failed. Scan the code again.')}
    finally {conn.close();active--}
  })
  peer.on('disconnected',()=>{
    progress('Signaling disconnected. Reconnecting…')
    if (!peer.destroyed) setTimeout(()=>peer.reconnect(),3000)
  })
  peer.on('error',()=>progress('Could not connect. Refresh this window and try again.'))
  peer.on('open',()=>progress('Ready to render.'))
  progress('Ready to render.')
}
main().catch(e=>progress(e.message||'Could not start the studio.'))
