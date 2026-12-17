import * as T from 'three'
import {gemGeometry} from './gems-geometry.js'

// A tiny procedural HDR studio. Curved metal reflects the actual card shapes,
// including the negative fill between strips. No remote environment assets.
export function makeStudio() {
  const w=512,h=256, data=new Uint16Array(w*h*4)
  const panels=[
    // azimuth, elevation, half-width, half-height, radiance, softness
    [.02,.77,.89,.21,5.9,.06], [1.15,.23,.18,.84,3,.075],
    [2.1,.65,.45,.63,2.3,.03], [-1.85,.37,.21,.89,7,.04],
    [-.66,.25,.19,.78,2.65,.06], [-2.66,.05,.26,.89,1,.03],
    [2.65,-.55,1.43,.12,1.1,.06], [-.85,-.76,1.42,.15,2.05,.08],
    [.58,-.24,.086,.82,1.64,.025], [1.69,.25,.07,.69,5,.02],
    [-1.33,.12,.038,.7,2.8,.014], [-3.03,.92,1.5,.33,3,.16],
  ]
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const a=(x/w-.5)*2*Math.PI, el=(y/h-.5)*Math.PI
    let e=.008+.034*(Math.cos(a*3.5+el*3)+1)/2+Math.max(0,-el-.6)*.48
    for(const [az,cy,rx,ry,p,s] of panels) {
      const dx=Math.abs(Math.atan2(Math.sin(a-az),Math.cos(a-az)))
      const d=Math.max(dx-rx,Math.abs(el-cy)-ry)
      e+=p*(1-T.MathUtils.smoothstep(d,-s,s))
    }
    const i=(x+y*w)*4, cool=.034*Math.sin(a+el)
    data[i]=T.DataUtils.toHalfFloat(e*(1+cool))
    data[i+1]=T.DataUtils.toHalfFloat(e)
    data[i+2]=T.DataUtils.toHalfFloat(e*(1-cool))
    data[i+3]=T.DataUtils.toHalfFloat(1)
  }
  const t=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType)
  t.minFilter=t.magFilter=T.LinearFilter
  t.wrapS=T.RepeatWrapping
  t.mapping=T.EquirectangularReflectionMapping
  t.needsUpdate=true
  return t
}

const cached=new Map()
// Opposing convex facets form half-spaces. Use the actual cut planes for
// step/brilliant stones and a convex optical proxy for curved fancy outlines.
function getPlanes(cut) {
  if (!['emerald','asscher','baguette','trillion','hexagon','rose'].includes(cut)) cut='round'
  if(cached.has(cut)) return cached.get(cut)
  const geometry=gemGeometry(cut,1,1)
  const list=[], normal=new T.Vector3(), pos=new T.Vector3()
  for(let i=0;i<geometry.attributes.normal.count;i+=3){
    normal.fromBufferAttribute(geometry.attributes.normal,i)
    if(Math.abs(normal.y)<.01) continue
    const d=normal.dot(pos.fromBufferAttribute(geometry.attributes.position,i))
    if(list.every(v=>v.x*normal.x+v.y*normal.y+v.z*normal.z<.99999)){
      list.push(new T.Vector4(normal.x,normal.y,normal.z,d))
    }
  }
  geometry.dispose()
  cached.set(cut,list)
  return list
}
export function diamondShader(item,studio) {
  const spec=item.userData
  const planes=getPlanes(spec.cut)
  const exp=new T.ShaderMaterial({
    name: 'Facet optics · '+spec.stone,
    uniforms:{
      env:{value:studio},tint:{value:new T.Color(spec.color)},indexRI:{value:spec.ior},
      proportions:{value:new T.Vector3(spec.widthMM,spec.widthMM,spec.widthMM*spec.ratio)},
      planes:{value:planes},
    },
    defines:{PLANE_COUNT:planes.length},
    vertexShader:`
      varying vec3 eye, localPoint, frontNormal;
      varying mat3 worldRot;
      void main(){
        worldRot=mat3(modelMatrix);
        localPoint=position;
        frontNormal=normal;
        eye=normalize((modelMatrix*vec4(position,1.)).xyz-cameraPosition)*worldRot;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform vec4 planes[PLANE_COUNT];
      uniform vec3 proportions, tint;
      uniform float indexRI;
      uniform sampler2D env;
      varying vec3 eye, localPoint, frontNormal;
      varying mat3 worldRot;
      vec3 environment(vec3 dir){
        vec3 r=normalize(worldRot*dir);
        vec2 uv=vec2(atan(r.z,r.x)*0.15915494+.5,asin(clamp(r.y,-1.,1.))*.31830989+.5);
        return texture2D(env,uv).rgb;
      }
      vec3 fire(vec3 dir,vec3 n){
        vec3 shift=cross(dir,n)*.027*max(indexRI-1.,.2);
        return vec3(environment(dir+shift).r,environment(dir).g,environment(dir-shift).b);
      }
      void main(){
        vec3 n=normalize(frontNormal), incoming=normalize(eye);
        vec3 d=refract(incoming,n,1./indexRI);
        vec3 p=localPoint/proportions;
        float f=pow((indexRI-1.)/(indexRI+1.),2.);
        float fr=f+(1.-f)*pow(1.-max(0.,dot(-incoming,n)),5.);
        vec3 reflected=environment(reflect(incoming,n));
        vec3 interior=vec3(0.);
        float weight=1.;
        for(int bounce=0;bounce<4;bounce++){
          vec3 s=d/proportions;
          float distanceToEdge=1.e8;
          vec3 facet=-n;
          for(int k=0;k<PLANE_COUNT;k++){
            vec4 plane=planes[k];
            float denominator=dot(plane.xyz,s);
            float t=(plane.w-dot(plane.xyz,p))/denominator;
            if(denominator>0.000001 && t>.00001 && t<distanceToEdge){
              distanceToEdge=t;
              facet=plane.xyz;
            }
          }
          if(distanceToEdge>1.e6) break;
          p+=s*distanceToEdge;
          facet=normalize(facet/proportions);
          vec3 exitRay=refract(d,-facet,indexRI);
          if(dot(exitRay,exitRay)>.1){
            interior+=fire(exitRay,facet)*weight*(1.-f);
            weight*=f;
            if(weight<.2) break;
          }
          d=reflect(d,facet);
        }
        interior+=fire(d,n)*weight*.78;
        vec3 c=mix((interior+.013)*tint,reflected,fr);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  // Other consumers (e.g. CPU scan previews) may sample the base swatch.
  exp.color=new T.Color(spec.color)
  return exp
}
