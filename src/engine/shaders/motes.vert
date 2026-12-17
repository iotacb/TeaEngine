precision highp float;
precision highp sampler2DShadow;
precision highp sampler3D;
in vec3 position;
uniform mat4 projectionMatrix,viewMatrix,uLightMatrix,uTorchMatrix;
uniform sampler2DShadow tShadow,tTorch;
uniform vec3 cameraPosition,uSun,uAim,uTorch,uEnergy;
uniform vec2 uSize;
uniform float uTime,uFlash,uDust;
out vec3 light;
#ifdef WEBGPU
out vec2 vPoint;
#endif
#if DUST_VOLUMES > 0
uniform int uDustBase;
uniform vec3 uDustBox[DUST_VOLUMES*2],uGrid,uGridSize;

uniform float uCell,uGI;
float indoor(vec3 p){
  float cover=-1.;
  for(int i=0;i<DUST_VOLUMES;i++){
    vec3 inside=min(p-uDustBox[i*2],uDustBox[i*2+1]-p);
    cover=max(cover,min(inside.x,min(inside.y,inside.z)));
  }
  return smoothstep(-.05,.47,cover);
}
#endif
void main(){
  // Periodic world-space fields. A seed wraps only beyond its fade
  // sphere, so the dust stays in the room as the observer walks.
  bool local=false;
  #if DUST_VOLUMES > 0
    #ifdef WEBGPU
    local=gl_InstanceID>=uDustBase;
    #else
    local=gl_VertexID>=uDustBase;
    #endif
  #endif
  float span=local?11.6:15.;
  float phase=position.x*183.9+position.y*72.4;
  vec3 p=position*span+vec3(.023,-.028,.012)*uTime;
  p+=.094*sin(vec3(.48,.75,.35)*uTime+position.zxy*39.);
  vec3 toMote=mod(p-cameraPosition+span*.5,span)-span*.5;
  float d=length(toMote);
  float fade=smoothstep(.35,1.15,d)*(1.-smoothstep(.3*span,.49*span,d));
  vec3 world=cameraPosition+toMote;
  vec4 v=viewMatrix*vec4(world,1.);
  gl_Position=projectionMatrix*v;
  #if DUST_VOLUMES > 0
    if(local)fade*=indoor(world);
  #endif
  float size=(.44+position.x*.57)*uSize.y*(local?.0118:.0094)/max(.97,-v.z);
  #ifdef WEBGPU
  // WebGPU point primitives have a fixed size. Expand each seed into
  // a four-corner strip with the same subpixel footprint instead.
  vPoint=vec2(gl_VertexID&1,gl_VertexID>>1);
  gl_Position.xy+=(vPoint*2.-1.)*clamp(size,local?1.56:1.,7.)*gl_Position.w/uSize;
  #else
  gl_PointSize=clamp(size,local?1.56:1.,7.);
  #endif
  if(fade<.001||v.z>-.2||any(greaterThan(abs(gl_Position.xy),vec2(gl_Position.w*1.04)))){
    gl_Position=vec4(3.,3.,3.,1.);light=vec3(0.);return;
  }
  vec3 shadow=(uLightMatrix*vec4(world,1.)).xyz;
  float direct=texture(tShadow,shadow);
  float forward=max(0.,dot(normalize(toMote),uSun));
  float phaseFunction=(local?.158:.072)+pow(forward,3.)*1.52;
  vec3 scatter=direct*uEnergy*vec3(.0703,.08475,.10434)*phaseFunction;
  #if DUST_VOLUMES > 0
  // A diffuse contribution from the upward face of the room probe.
  // Lamp and sun remain directional and respect their shadow maps.
  if(local){
    vec3 g=clamp((world-uGrid)/uCell+.5,vec3(.5),uGridSize-.5)/uGridSize;
    g.y=(g.y+2.)/6.;
    scatter+=min(vec3(.154),probeRadiance(g)*1.1625)*uGI;
  }
  #endif
  if(uFlash>.001){
    vec4 q=uTorchMatrix*vec4(world,1.);
    float beam=smoothstep(.85,.985,dot(normalize(world-uTorch),uAim));
    scatter+=vec3(.71,.81,1.)*texture(tTorch,q.xyz/max(.01,q.w))*beam*uFlash*2.15;
  }
  light=scatter*fade*uDust*(.39+.31*sin(uTime*1.22+phase))*min(1.,size);
}
