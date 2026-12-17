precision highp float;
precision highp sampler2D;
uniform mat4 projectionMatrix,viewMatrix;
uniform vec3 uWaterOrigin;
uniform vec2 uSpacing,uNearFar;
uniform vec4 uWaves[WAVE_COUNT];
uniform sampler2D tGrid;
uniform float uWaterTime,uSwell;
out vec3 vP;
out vec2 vSlope,vFilm;
#ifdef OCEAN
out float vSpan;
#endif
#ifdef SURF
uniform sampler2D tLastWash;
out vec4 vSurf;
out vec4 vWash;
float runup(float wave,float slope,float shoal){
  return wave+shoal*(.26+.54*wave+.43*wave*wave-.94*wave*slope);
}
#endif
#ifdef CASCADE
#ifdef SPRAY
in vec3 position;
#ifdef IMPACT
uniform vec4 uRings[8];
uniform float uLaunch[8],uWaterDepth;
#else
in vec3 aLife,aCenter,aMotion;
#endif
uniform vec3 cameraPosition;
out float vSeed;
#ifdef CONTACT
out vec3 vDisc;
#endif
#else
in vec3 position;
in vec3 normal;
in vec2 aFoam;
in vec3 aVelocity;
out vec3 vNormal,vVelocity;
#endif
#else
#ifdef OVERFLOW
in vec3 position,aOut;
#elif !defined(OCEAN)
in float aCover;
#endif
float neighbour(ivec2 p,ivec2 size,float h){
  vec4 q=texelFetch(tGrid,clamp(p,ivec2(0),size-1),0);
  return mix(h,q.r,step(.5,q.a));
}
#endif

void main(){
#ifdef CASCADE
#ifdef SPRAY
#ifdef IMPACT
  // Use the contact clock, so a paused or multi-sample still retains
  // the exact same crown and launch velocities.
  int index=gl_InstanceID/80;
  vec4 ring=uRings[index];
  float k=float(gl_InstanceID%80);
  vec3 seed=fract(vec3(k+ring.z)*vec3(.618034,.754878,.56984));
  float age=max(0.,uWaterTime-ring.z-seed.y*.032);
  vec2 dir=vec2(cos(seed.x*6.283185),sin(seed.x*6.283185));
  float strength=ring.w*mix(.32,1.,smoothstep(.01,.19,uWaterDepth));
  float jet=1.-smoothstep(.0,.25,seed.z);
  float vy=strength*(1.35+seed.y*1.49+jet*1.86);
  vec2 vel=dir*strength*(.32+seed.z*1.31);
  vec3 aCenter=vec3(ring.xy+dir*.052+vel*age,uLaunch[index]+age*(vy-4.905*age)).xzy;
  vec3 aMotion=vec3(vel,vy-9.81*age).xzy;
  vec3 aLife=vec3(clamp((2.*vy/9.81-age)*6.,0.,1.),(.002+.009*seed.y)*strength,seed.z);
  if(aLife.x<=0.){gl_Position=vec4(0.,0.,2.,1.);return;}
#endif
  vFilm=aLife.xy;
  vSeed=aLife.z;
  vSlope=position.xy;
  vec3 right=vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
  vec3 up=vec3(viewMatrix[0].y,viewMatrix[1].y,viewMatrix[2].y);
  vec3 view=normalize(cameraPosition-aCenter);
  if(aLife.y>.1){
    float spread=aLife.y*(2.45-1.9*aLife.x);
    vP=aCenter+spread*(right*position.x+up*position.y);
  }else{
    bool jet=aLife.y<0.;
    vec3 side=cross(view,aMotion);
    side=dot(side,side)>.0001?normalize(side):right;
    float width=jet?-aLife.y*(.58+.42*vSeed):aLife.y;
    float lengthScale=jet?min(.016,1.35*width/max(.01,length(aMotion))):.005;
#ifdef CONTACT
    vDisc=side*position.x+cross(side,view)*position.y;
    if(vSeed>=1.){
      width=jet?-aLife.y*(1.12+min(.29,1.-aLife.x)*3.2):aLife.y;
      lengthScale=min(jet?.012:.003,1.32*width/max(.01,length(aMotion)));
    }
#endif
    vec3 axis=aMotion*lengthScale+cross(side,view)*width;
    vP=aCenter+axis*position.y+side*width*position.x;
  }
#else
  vP=position;
  vSlope=vec2(0.);
  vNormal=normal;
  vVelocity=aVelocity;
  vFilm=aFoam;
#endif
#else
  ivec2 size=textureSize(tGrid,0);
#ifdef OCEAN
  const int border=32;
#else
  const int border=0;
#endif
#ifdef OVERFLOW
  ivec2 p=ivec2(position.xz);
#else
  int stride=size.x+2*border;
  ivec2 p=ivec2(gl_VertexID%stride,gl_VertexID/stride)-border;
#endif
  vec2 xz=uWaterOrigin.xz+vec2(p)*uSpacing;
  vec4 c=vec4(0.,0.,0.,1.);
  vSlope=vec2(0.);
  ivec2 edge=clamp(p,ivec2(0),size-1);
  if(all(equal(edge,p))){
    c=texelFetch(tGrid,p,0);
    float dx=neighbour(p+ivec2(1,0),size,c.r)-neighbour(p-ivec2(1,0),size,c.r);
    float dz=neighbour(p+ivec2(0,1),size,c.r)-neighbour(p-ivec2(0,1),size,c.r);
    vSlope=vec2(dx,dz)*.5/uSpacing;
  }
#ifdef OCEAN
  vec2 d=vec2(p-edge)/float(border);
  xz+=d*d*d*uNearFar.y*2.;
#endif
  vFilm=c.ba;
#if !defined(OCEAN) && !defined(OVERFLOW)
  vFilm.y-=aCover;
#endif
  float h=c.r;
  float swell=0.;
  vec2 gradient=vec2(0.);
#if defined(OCEAN) && !defined(SURF)
  // Crests travelling away from a hull break beyond the contact patch.
  // Use only simulated elevation and rise speed, separate from swell.
  float breaking=smoothstep(.012,.086,h+.023*c.g)*smoothstep(.0,.029,h);
  vFilm.x=max(.59*vFilm.x,.61*breaking);
#endif
  float weight=1.;
#ifdef SURF
  float bedDepth=(c.a-1.)*2.*max(.05,uSwell);
  float shoal=clamp(1.-bedDepth/(3.*max(.05,uSwell)),0.,1.);
  if(any(notEqual(edge,p))){
    shoal=0.;
    bedDepth=10.;
  }
  vFilm.y=1.;
#endif
#ifdef OCEAN
  // Fade under-resolved wavelengths before the stretched border aliases.
  float coarse=max(abs(d.x),abs(d.y));
  vSpan=6.*uNearFar.y*coarse*coarse/float(border);
#endif
  for(int i=0;i<WAVE_COUNT;i++){
    vec4 w=uWaves[i];
#ifdef OCEAN
    weight=1.-smoothstep(.72,2.4,vSpan*length(w.xy));
#endif
    float phase=dot(w.xy,xz)+w.w;
    float wave=sin(phase),slope=cos(phase);
#ifdef SURF
    if(i==0){
      vSurf.xyz=vec3(shoal,wave,slope);
      wave=runup(vSurf.y,vSurf.z,shoal);
      slope+=shoal*(.54*slope+.86*vSurf.y*slope-.94*cos(2.*phase));
    }else weight*=1.-.64*shoal;
#endif
    swell+=weight*w.z*wave;
    gradient+=w.xy*(weight*w.z*slope);
  }
#ifndef SURF
  // Match WaterSurface.swellAt. Scale only the open-water spectrum,
  // leaving contact waves and their normals independent.
  float x=swell/max(.000001,uSwell);
  gradient*=1.36-1.08*x*x;
  swell*=1.36-.36*x*x;
#endif
  vSlope+=gradient;
  h+=swell;
#ifdef OVERFLOW
  // Follow the surge across the lip, then turn down under gravity.
  // A dry edge collapses to zero width without leaving a vertical cut.
  float lip=max(uWaterOrigin.y,position.y);
  float head=max(0.,uWaterOrigin.y+h-lip);
  float u=aOut.y;
  float curl=1.7+.13*sin(dot(xz,vec2(5.3,4.7))-uWaterTime*3.1)
                 +.06*sin(dot(xz,vec2(12.1,14.7))+uWaterTime*4.3);
  xz+=aOut.xz*(head*curl*u);
  h-=(head+(.04+lip-position.y)*smoothstep(0.,.08,head))*u*u;
  vSlope=mix(vSlope,-aOut.xz*(2.24*u/curl),smoothstep(0.,.45,u));
  vFilm.x=mix(vFilm.x,.59,u);
#endif
#ifdef SURF
  vSurf.w=h+bedDepth;
  // Fade each sample before interpolation. The last bubbles vanish
  // first, then the sand slowly loses its wet sheen.
  float stamp=texelFetch(tLastWash,edge,0).r;
  float age=max(0.,uWaterTime-stamp);
  vWash.xy=1.-smoothstep(vec2(1.2,.09),vec2(5.3,2.1),vec2(age));
  vWash.x=max(vWash.x,smoothstep(.0,.055,vSurf.w));
  // Freeze a different foam pattern at each retreat.
  vWash.zw=sin(stamp*vec2(1.35,1.86));
  // Keep the film above the bed, preserving the true water column.
  h=max(h,.032-bedDepth);
#endif
  vP=vec3(xz.x,uWaterOrigin.y+h,xz.y);
#endif
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
#ifndef CASCADE
  // Keep the interface in front of a diving eye even inside the
  // camera's near plane. The fragment restores ordinary scene depth.
  gl_Position.z=mix(gl_Position.w,gl_Position.z,.01);
#endif
}
