import {show,bind,$,busy,escape} from './ui.js'
import {detectCard} from './reconstruct.js'
import {sectors,tau,coverage,poseSector,orbitPose,inspectFrame,cropFrame} from './capture-core.js'
import './capture.css'

const settings=()=>({
  diameterMM:Number($('pieceWidth').value),
  heightMM:$('pieceHeight').value?Number($('pieceHeight').value):undefined,
  resolution:Number($('scanQuality').value),
  passes:Number($('passCount').value)
})
const canvasContext=size=>{
  const c=document.createElement('canvas')
  c.width=c.height=size
  return c.getContext('2d',{willReadFrequently:true})
}
const frameSize=resolution=>resolution>=180?720:resolution>=130?544:448
function validate(){
  for(const id of ['pieceWidth','pieceHeight']) if(!$(id).checkValidity()) {
    $(id).closest('details').open=true
    $(id).reportValidity()
    return false
  }
  return true
}
function retry(message,onFrames) {
  show('<h2>Try another capture</h2><p role="alert">'+escape(message)+'</p><button id="scanRetry" class="primary wide">Back to capture</button>')
  bind('scanRetry',()=>openCapture(onFrames))
}

export function openCapture(onFrames) {
  const picker=$('videoFile')
  show(`<h2>New scan</h2>
    <p>Lay the piece flat in soft light. Keep it still and move your phone around it, first low, then higher.</p>
    <button id="openCamera" class="primary wide"><i data-i="Camera"></i>Use camera</button>
    <button id="importVideo" class="secondary wide"><i data-i="Upload"></i>Import video</button>
    <div class="scanIntro"><img src="/capture-card.svg" alt="Blue card with four colored dots">
      <p><a href="/capture-card.svg" target="_blank" rel="noopener">Print the calibration card</a> at 100% on matte paper. Check the 28 mm scale. Center a piece up to 26 mm and keep all four dots visible.</p></div>
    <p class="small">Without a card, use a plain contrasting surface. Set the outer width below. Video should show one steady 360° orbit in 20–30 seconds. Camera angles and scale will be approximate.</p>
    <details class="scanOptions"><summary>Measurements &amp; capture options</summary>
      <div class="scanFieldRow"><label>Outer width (mm)<input id="pieceWidth" type="number" required step="any" min=".5" max="1000" inputmode="decimal" value="21"></label>
      <label>Height (mm)<input id="pieceHeight" type="number" step="any" min=".1" max="1000" inputmode="decimal" placeholder="Optional"></label></div>
      <p class="small">Width sets the scale without a card. For rings, measure across the outside of the band. Height is the maximum distance above the table. Enter it to limit raised surfaces on solid pieces.</p>
      <label>Imported video without card<select id="passCount"><option value="1">One orbit · 45°</option><option value="2">Two equal orbits · 33° then 62°</option></select></label>
      <label>Surface detail<select id="scanQuality"><option value="104">Quick</option><option value="140" selected>Balanced</option><option value="192">Fine · more memory</option></select></label>
    </details>
    <button id="demo" class="wide"><i data-i="Rotate3d"></i>Try a sample scan</button>`,()=>{
      picker.onchange=null
      picker.value=''
    })
  bind('demo',()=>onFrames(null,{source:'Demo',resolution:120,diameterMM:21}))
  bind('openCamera',()=>{if(validate()) return live(onFrames,settings())})
  bind('importVideo',()=>{if(validate()) picker.click()})
  picker.onchange=()=>{
    const file=picker.files?.[0]
    if(file) importVideo(file,onFrames,settings()).catch(e=>retry(e.message,onFrames))
  }
}

function waitFor(media,event,signal,timeout=15000) {
  return new Promise((resolve,reject)=>{
    let timer
    const clean=()=>{
      clearTimeout(timer)
      media.removeEventListener(event,done)
      media.removeEventListener('error',failed)
      signal.removeEventListener('abort',aborted)
    }
    const done=()=>{clean();resolve()}
    const failed=()=>{clean();reject(new Error('This video could not be read. Try an MP4 or MOV supported by your browser.'))}
    const aborted=()=>{clean();reject(new DOMException('Cancelled','AbortError'))}
    if(signal.aborted) return aborted()
    timer=setTimeout(failed,timeout)
    media.addEventListener(event,done)
    media.addEventListener('error',failed)
    signal.addEventListener('abort',aborted)
  })
}
async function importVideo(file,onFrames,options) {
  const video=document.createElement('video'),url=URL.createObjectURL(file)
  const controller=new AbortController(),{signal}=controller
  const progress=busy('Reading video',()=>{
    controller.abort();video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url)
  })
  progress(null,'Checking the recording')
  video.muted=true;video.playsInline=true;video.preload='auto'
  try {
    const ready=waitFor(video,'loadedmetadata',signal)
    video.src=url
    await ready
    if(!Number.isFinite(video.duration)) {
      // MediaRecorder WebM may have no explicit duration. Let the decoder
      // find its end rather than interpreting Infinity as a time range.
      const discovered=waitFor(video,'durationchange',signal)
      video.currentTime=1e8
      await discovered
    }
    const duration=video.duration
    if(!Number.isFinite(duration)||duration<=.3) throw new Error('Choose a video showing an entire orbit around the piece.')
    const size=frameSize(options.resolution),ctx=canvasContext(size),frames=[]
    const count=options.resolution>=180?36:32
    let cards=0
    for(let i=0;i<count;i++) {
      const t=((i+.35)/count)*duration
      const sought=waitFor(video,'seeked',signal)
      video.currentTime=t
      await sought
      if(signal.aborted) return
      const image=cropFrame(video,ctx,size)
      const pose=detectCard(image)
      if(pose) cards++
      const {azimuth,elevation}=pose??orbitPose(i,count,options.passes)
      frames.push({image,azimuth,elevation,time:t})
      progress((i+1)/count,`Reading view ${i+1} of ${count} · ${cards} calibrated`)
    }
    if(!signal.aborted) return await onFrames(frames,{...options,source:'Video'})
  } catch(e) {if(e.name!=='AbortError') throw e}
}

function drawCloud(ctx,bins,current,ready,phase) {
  const s=ctx.canvas.width,c=s*.5
  ctx.clearRect(0,0,s,s)
  ctx.save()
  ctx.lineWidth=2;ctx.shadowColor='#0006';ctx.shadowBlur=5
  for(let i=0;i<2*sectors;i++) {
    const row=i>=sectors?1:0
    const active=current===i
    const a=(i%sectors)/sectors*tau-Math.PI/2
    const filled=!!bins[i]
    for(let k=0;k<20;k++) {
      const t=a+((k%5)-2)*.063
      const radius=s*(.403-row*.052+((k/5|0)-1.5)*.009)
      const x=c+radius*Math.cos(t),y=c+radius*Math.sin(t)*.82
      const r=active?3.6+Math.sin(phase)*.8:filled?3:2
      ctx.beginPath();ctx.arc(x,y,r,0,tau)
      ctx.fillStyle=active?(ready?'#ffe69d':'#ffbf63'):filled?'#7ef2b3':'#ffffff9e'
      ctx.fill()
    }
  }
  ctx.strokeStyle='#ffffffa0'
  ctx.beginPath();ctx.moveTo(c-9,c);ctx.lineTo(c+9,c);ctx.moveTo(c,c-9);ctx.lineTo(c,c+9);ctx.stroke()
  ctx.restore()
}

async function live(onFrames,options) {
  if(!navigator.mediaDevices?.getUserMedia) return retry('Camera access requires HTTPS and a supported browser. You can also import a video.',onFrames)
  let active=true,stream,raf,started=false,locked=false,mode=null,lastSample=0,lastCheck=0,previous=null
  let pass=0,waiting=false,staged=false,zoom=1
  const slots=Array(2*sectors).fill(null),size=frameSize(options.resolution)
  const preview=canvasContext(192),full=canvasContext(size)
  function dispose(){
    active=false
    cancelAnimationFrame(raf)
    stream?.getTracks().forEach(track=>track.stop())
  }
  show(`<h2>Orbit capture</h2>
    <div class="camera" id="scanCam">
      <video id="liveFeed" muted autoplay playsinline></video><canvas id="cloud" width="720" height="720"></canvas>
      <span class="capBadge" id="capMode">Starting camera</span>
      <span class="capBadge capProgress" id="capProgress">0 / 32</span>
      <button id="capZoom" aria-label="Cycle center crop before starting capture" title="Center crop only">1×</button>
    </div>
    <div id="capStats">${['Distance','Focus','Light','Motion'].map((label,i)=>'<span id="stat'+i+'" data-good="false">'+label+'</span>').join('')}</div>
    <p id="cue" role="status" aria-live="polite">Allow access to your camera.</p>
    <div class="capActions"><button id="backCapture" class="secondary wide">Back</button><button id="record" class="primary wide" disabled>Start orbit</button></div>
    <p id="capHelp">Place the piece in the center. Begin about 30° above the table.</p>`,dispose)
  const video=$('liveFeed'),overlay=$('cloud').getContext('2d')
  bind('backCapture',()=>openCapture(onFrames))
  bind('capZoom',()=>{
    if(started) return
    zoom=zoom===1?1.5:zoom===1.5?2:zoom===2?3:1
    video.style.transform='scale('+zoom+')'
    $('capZoom').textContent=zoom+'×'
    $('capHelp').textContent='The center crop changes framing only. Step back if the camera cannot focus.'
    previous=null
  })
  async function finish(){
    if(locked) return
    locked=true
    const frames=slots.filter(Boolean)
    if(frames.length<5) {locked=false;return}
    dispose()
    return onFrames(frames,{...options,source:'Camera'})
  }
  bind('record',async()=>{
    if(waiting) {
      waiting=false;pass=1;lastSample=performance.now()-1100
      $('record').textContent='Finish';$('capHelp').textContent='Make one more complete orbit at the higher angle.'
    } else if(!started) {
      $('capZoom').hidden=true
      started=true;mode=staged?'card':'guided';lastSample=performance.now()-1100
      $('record').textContent='Finish'
      $('record').disabled=true
      $('capHelp').textContent=mode==='card'?'Fill the outer dots at a low angle, then lift the phone to fill the inner dots.':'Timed guide only. Complete one steady 360° orbit in 18 seconds. Keep a constant distance.'
    } else await finish()
  })
  try {
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false})
    if(!active) {dispose();return}
    video.srcObject=stream;video.muted=true
    await video.play()
    if(!active) return
    const track=stream.getVideoTracks()[0]
    track.onended=()=>{if(active) retry('The camera stopped. Reopen it or import a video.',onFrames)}
    const loop=now=>{
      if(!active||locked) return
      if(now-lastCheck<150||!video.videoWidth) {raf=requestAnimationFrame(loop);return}
      lastCheck=now
      try {
        const q=inspectFrame(cropFrame(video,preview,192,zoom),previous)
        previous=q.gray;staged=!!q.card
        const card=mode==='card'||(!mode&&staged)
        const statuses=[q.distance,q.sharp,q.light,q.stable]
        statuses.forEach((v,i)=>$('stat'+i).dataset.good=String(v))
        let {low,high,count}=coverage(slots)
        const ready=q.ready&&(!card||!!q.card)
        const current=card?(q.card?poseSector(q.card):-1):count
        $('capMode').textContent=card?'Card tracked':'Timed orbit'
        let cue=q.cue
        if(card&&!q.card) {$('capMode').textContent='Card lost';cue='Bring all four colored dots back into view.'}
        if(!started) {
          $('record').disabled=!ready
          if(ready) cue=card?'Card found. Start with a low orbit.':'Ready. Move at the pace of the dots.'
        } else if(waiting) {
          cue='Lift the camera to about 60° for the second orbit.'
        } else {
          const interval=card?240:1100
          if(ready&&current>=0&&current<slots.length&&!slots[current]&&now-lastSample>=interval) {
            const image=cropFrame(video,full,size,zoom)
            const pose=card?detectCard(image):orbitPose(count,slots.length)
            if(pose) {
              const index=card?poseSector(pose):count
              if(!slots[index]) {
                slots[index]={image,azimuth:pose.azimuth,elevation:pose.elevation}
                lastSample=now
              }
            } else cue='Hold the phone steady with all four dots visible.'
          }
          ;({low,high,count}=coverage(slots))
          $('record').disabled=card?Math.max(low,high)<10:count<sectors
          if(!card&&pass===0&&count===sectors) {
            waiting=true;$('record').textContent='Next orbit'
            $('capHelp').textContent='Return to your starting side, then raise the phone.'
            cue='First orbit complete. Raise the camera to about 60°.'
          } else if((card&&coverage(slots).complete)||count===slots.length) {
            $('capProgress').textContent=count+' / 32'
            finish().catch(e=>retry(e.message,onFrames))
            return
          } else if(!cue) {
            cue=card?(low>=15?'Lift to about 60° and fill the inner dots.':high>=15?'Lower to 30° and fill the outer dots.':'Move slowly to fill the empty dots.'):
              'Keep moving steadily. '+(sectors-(count%sectors))+' views left on this orbit.'
          }
        }
        $('capProgress').textContent=count+' / 32'
        if($('cue').textContent!==cue) $('cue').textContent=cue
        drawCloud(overlay,slots,current,ready,now*.006)
        raf=requestAnimationFrame(loop)
      } catch(e) {if(active) retry(e.message,onFrames)}
    }
    raf=requestAnimationFrame(loop)
  } catch(e) {
    if(!active) return
    retry(e.name==='NotAllowedError'?'Camera permission is off. Allow it in your browser settings or import a video.':'No camera is available. Connect a camera or import a recording.',onFrames)
  }
}
