precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
precision highp sampler2DShadow;
in vec3 vP,vN;
in vec2 vUV,vLM;
flat in vec4 vPigment,vSurface;
flat in vec4 vMaps,vMicro,vCoat,vFilm,vPane;
uniform vec3 cameraPosition,uSun,uEnergy,uGrid,uGridSize,uTorch,uAim;
uniform float uCell,uGI,uTime,uClip,uShadowTexel,uFlash,uShadows,uRain,uSoftness,uWind;
uniform int uLightCount;
uniform float uLamps;
#ifdef CLOTH
uniform vec4 uFabric,uTrim;
#endif
uniform sampler2DArray tAlbedo,tRelief;
uniform sampler2D tWeather,tMirror,tPool,tContact;
#ifdef PANE
uniform sampler2D tGlassColor,tGlassDepth;
uniform vec3 uPaneClip;
uniform vec2 uSize,uLens,uNearFar;
#endif
uniform vec4 uClimate;
uniform int uBasinCount;
uniform vec4 uBasin[8],uWaterLight[8],uWaterRange[8],uWaterMotion[8];
uniform vec4 uWaterFronts[12];
#ifdef WEBGPU
layout(std430,set=0,binding=3) readonly buffer PoolLight { float flux[]; };
uniform vec4 uFocusGrid[8];
float waterFlux(vec2 uv,vec4 grid){
  vec2 texel=clamp(uv*grid.xy-.5,vec2(0.),grid.xy-1.);
  ivec2 at=ivec2(floor(texel));
  int w=int(grid.x);
  int base=int(grid.z)+at.y*w+at.x;
  int sx=at.x<w-1?1:0;
  int sy=at.y<int(grid.y)-1?w:0;
  vec2 f=fract(texel);
  return mix(mix(flux[base],flux[base+sx],f.x),mix(flux[base+sy],flux[base+sy+sx],f.x),f.y);
}
#endif
uniform float uDrift;
uniform vec4 uWetRect,uWetGrid;
float waterFilm(vec3 p){
  if(uWetGrid.x<1.)return -1.;
  vec2 q=(p.xz-uWetRect.xy)*uWetRect.zw;
  if(any(greaterThan(abs(q-.5),vec2(.5))))return -1.;
  vec2 grid=q*uWetGrid.xy-.5;
  float sum=0.,w=0.;
  for(int k=0;k<4;k++){
    vec2 a=floor(grid)+vec2(k&1,k>>1);
    vec2 idx=clamp(a,vec2(0.),uWetGrid.xy-1.)+vec2(0.,uWetGrid.w);
    vec2 rg=texelFetch(tShelter,ivec2(idx),0).rg;
    float h=(rg.g*255.-128.)*.004+uWetGrid.z;
    vec2 weights=1.-abs(a-grid);
    if(rg.g>.002&&abs(p.y-h)<.085){
      w+=weights.x*weights.y;sum+=weights.x*weights.y*rg.r;
    }
  }
  return w>0.?sum/w:-1.;
}
uniform float uAO,uContactScale;
uniform sampler2DShadow tShadow,tTorch,tDynamic;
uniform mat4 uDynamicMatrix;
uniform float uDynamic;

uniform mat4 uLightMatrix,uTorchMatrix,uMirror,uPool;
uniform vec2 uPlanes;
uniform vec4 uPoints[8];
uniform vec3 uColors[8];
#ifndef REFLECT_PASS
uniform int uImpacts;
uniform vec4 uFronts[6];
uniform float uHeights[6];
uniform mat4 uCamera;
#endif
layout(location=0) out vec4 fragColor;
#ifdef DIFFUSE
layout(location=2) out vec4 bounceMaterial;
#endif
#ifdef MOTION
in vec4 vPreviousClip;
uniform vec2 uSize,uSubpixel;
  #ifdef DIFFUSE
  layout(location=3) out vec4 velocity;
  #elif defined(INSPECT)
  layout(location=2) out vec4 velocity;
  #else
  layout(location=1) out vec4 velocity;
  #endif
#endif
#ifdef INSPECT
layout(location=1) out vec4 inspection;
uniform int uChannel;
vec2 encodeSurface(vec3 n){
  n/=max(1.e-6,abs(n.x)+abs(n.y)+abs(n.z));
  vec2 xy=n.z<0. ? (1.-abs(n.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),n.xy)) : n.xy;
  return xy*.5+.5;
}
vec3 visualize(vec3 light){return sqrt(max(vec3(0.),light)/(.37+max(vec3(0.),light)));}
#endif

float sat(float v){return clamp(v,0.,1.);}
vec3 sq(vec3 a){return a*a;}
vec3 cubeFace(vec3 grid,float face) {
  grid.y=(grid.y+face)*(1./6.);
  return probeRadiance(grid);
}
// Trilinearly interpolated ambient cube. Offset the query away from a wall
// to bias the result towards the volume containing the visible face.
vec3 incident(vec3 p,vec3 n) {
  vec3 light=vec3(0.);
  if(vLM.x>0.) light=surfaceRadiance(vLM);
  else {
  vec3 g=clamp((p-uGrid)/uCell+n*.26+.5,vec3(.5),uGridSize-.5)/uGridSize;
  vec3 w=n*n;
    light=cubeFace(g,n.x<0.?1.:0.)*w.x+cubeFace(g,n.y<0.?3.:2.)*w.y+cubeFace(g,n.z<0.?5.:4.)*w.z;
  }
  return light;
}
uniform vec3 uShadowExtent;
// Expected depth change along the receiving plane in shadow coordinates.
// Both the compact cross and the solar disc must follow this slope.
vec2 receiverSlope(vec3 n){
  vec3 axes=mat3(uLightMatrix)*n;
  float cosine=dot(n,uSun);
  return axes.xy*uShadowExtent.xy*uShadowExtent.xy/(max(.085,abs(cosine))*uShadowExtent.z)*sign(cosine);
}
#ifdef SOLAR_TAPS
uniform sampler2D tBlockers;
uniform float uPhase;
// A finite sun is a disc of directions around the central shadow ray.
// Estimate the nearest solid layer from the red channel already attached
// to the architectural depth target. Its 8-bit precision is used only for
// penumbra width. Actual visibility is still compared at full depth.
float discVisibility(vec3 c, vec3 n, float center){
  vec2 invSpan=1./uShadowExtent.xy;
  vec2 slope=receiverSlope(n);
  float phase=fract(uPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2831853;
  vec2 axis=vec2(cos(phase),sin(phase));
  const mat2 turn=mat2(-.73737,.67549,-.67549,-.73737);
  float blockers=0.,gap=0.;
  float searchRadius=clamp(.104*uSoftness,.018,.132);
  for(int i=0;i<8;i++){
    vec2 delta=axis*(searchRadius*sqrt(float(i)/7.))*invSpan;
    float depth=1.-textureLod(tBlockers,c.xy+delta,0.).r;
    float distance=(c.z+dot(delta,slope)-depth)*uShadowExtent.z;
    if(distance>.28){
      // A nearby edge should stay sharp even with tree canopy behind it.
      float weight=1./(1.+distance);
      gap+=distance*weight;
      blockers+=weight;
    }
    axis=turn*axis;
  }
  // tan(angular radius) * distance to blocker, in world metres.
  vec2 radius=max(vec2(.84*uShadowTexel),min(.134,.00465*uSoftness*gap/max(blockers,.0001))*invSpan);
  float sum=center;
  for(int i=1;i<SOLAR_TAPS;i++){
    vec2 delta=axis*radius*sqrt((float(i)+.5)/float(SOLAR_TAPS));
    // Comparison maps have one level. Explicit zero gradients also keep
    // drivers from deriving implicit gradients across divergent fragments.
    sum+=textureGrad(tShadow,c+vec3(delta,dot(slope,delta)),vec2(0.),vec2(0.));
    axis=turn*axis;
  }
  return sum/float(SOLAR_TAPS);
}
#endif
float sunVisibility(vec3 p,vec3 n,float cosine) {
  vec3 c=(uLightMatrix*vec4(p+n*(.004+.014*(1.-cosine)),1.)).xyz;
  if(any(greaterThan(abs(c.xy-.5),vec2(.5))))return 1.;
  float bias=.000055+.000085*(1.-cosine);
  #if !defined(REFLECT_PASS) && !defined(SOLAR_TAPS)
  // Each hardware comparison covers four texels with different
  // depths. Account for the plane within that footprint as well.
  vec2 slope=receiverSlope(n);
  float range=uShadowTexel*dot(abs(slope),vec2(1.));
  bias=max(bias,min(.67*range,.08/uShadowExtent.z));
  #endif
  c.z-=bias;
  float s=texture(tShadow,c);
  #ifdef REFLECT_PASS
  return s;
  #elif defined(SOLAR_TAPS)
  return discVisibility(c,n,s);
  #else
  vec2 k=vec2(1.05,.42)*uShadowTexel*min(1.55,.62+uSoftness);
  vec3 a=vec3(k,dot(k,slope));
  vec3 b=vec3(k.y,-k.x,dot(vec2(k.y,-k.x),slope));
  s+=texture(tShadow,c+a);
  s+=texture(tShadow,c-a);
  s+=texture(tShadow,c+b);
  s+=texture(tShadow,c-b);
  return .2*s;
  #endif
}
// Cotangent vectors are UV gradients in cycles/metre. Keeping the
// handedness here also makes mirrored texture projections work.
void gradients(vec3 base,out vec3 du,out vec3 dv){
  vec3 dp1=dFdx(vP),dp2=dFdy(vP);
  vec2 duv1=dFdx(vUV),duv2=dFdy(vUV);
  vec3 a=cross(dp2,base),b=cross(base,dp1);
  float det=dot(dp1,a);
  float k=sign(det)/max(1.e-12,abs(det));
  du=(a*duv1.x+b*duv2.x)*k;
  dv=(a*duv1.y+b*duv2.y)*k;
}
vec3 microNormal(vec3 base,vec3 t,vec3 bt,vec2 slopes) {
  float k=inversesqrt(max(1.e-14,max(dot(t,t),dot(bt,bt))));
  return normalize(base+(t*slopes.x+bt*slopes.y)*k);
}
// Trace a shallow height field with explicit gradients. Fade relief
// below a pixel and at silhouettes, where a flat mesh cannot occlude.
vec2 parallaxUV(vec3 view,vec3 n,vec3 du,vec3 dv,vec2 dx,vec2 dy,float footprint){
  float facing=sat(dot(n,view));
  float h=vMicro.y*smoothstep(.04,.31,facing)*(1.-smoothstep(.75,3.,footprint/max(.0001,vMicro.y)));
  if(h<.00001 || vMaps.x<0.)return vUV;
  vec2 slope=vec2(dot(view,du),dot(view,dv))*h/max(.22,facing);
  #ifdef SOLAR_TAPS
    const int steps=8;
  #else
    const int steps=4;
  #endif
  vec2 top=vUV+slope*.5;
  float above=1.-textureGrad(tRelief,vec3(top,vMaps.x),dx,dy).b;
  for(int j=1;j<=steps;j++){
    float z=float(j)/float(steps);
    vec2 sampleUV=top-z*slope;
    float gap=1.-z-textureGrad(tRelief,vec3(sampleUV,vMaps.x),dx,dy).b;
    if(gap<=0.)return sampleUV-slope*(gap/max(above-gap,.00001))/float(steps);
    above=gap;
  }
  return top-slope;
}
float dielectricF0(float ior){
  float r=(ior-1.)/(ior+1.);
  return r*r;
}
#ifdef PANE
float paneZ(vec2 uv){
  float z=textureLod(tGlassDepth,uv,0.).r;
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,z);
}
vec3 throughPane(vec3 view,vec3 gn,float ior,float scatter,float beads,out float path,out float bent){
  vec2 uv=gl_FragCoord.xy/uSize;
  float pane=-dot(vP-cameraPosition,uCamera[2].xyz);
  vec3 ray=refract(-view,gn,1./ior);
  path=vPane.y/max(.12,-dot(ray,gn));
  // Parallel-sided slab. The exiting ray regains its incident direction
  // with a lateral offset. Project that offset at the background depth.
  vec3 exitShift=path*ray+view*(vPane.y/max(.08,dot(view,gn)));
  vec3 shift=transpose(mat3(uCamera))*exitShift;
  float behind=max(pane,paneZ(uv));
  vec2 offset=(shift.xy+shift.z*(2.*uv-1.)*uLens)/max(2.*uLens*behind,vec2(.01));
  offset+=beads*(transpose(mat3(uCamera))*gn).xy*.031;
  offset=clamp(offset,vec2(-.047),vec2(.047));
  vec2 centre=uv+offset;
  if(any(greaterThan(abs(centre-.5),vec2(.498)))||paneZ(centre)<pane-.01)centre=uv;
  vec3 clear=unpackLight(textureLod(tGlassColor,centre,0.).rgb);
  float radius=min(27.,scatter*(1.-pane/behind)*uSize.y*.068);
  bent=smoothstep(.04,.95,length((centre-uv)*uSize)+radius);
  if(radius<.34)return clear;
  // An opaque mullion in front of the pane must never bleed through the
  // frost. Reject foreground samples and renormalise the surviving taps.
  vec3 sum=clear*1.6;
  float weight=1.6;
  vec2 dir=vec2(.947,.321);
  const mat2 turn=mat2(-.73737,.67549,-.67549,-.73737);
  #ifdef SOLAR_TAPS
    const int count=12;
  #else
    const int count=6;
  #endif
  for(int j=0;j<count;j++){
    float r=(float(j)+.5)/float(count);
    vec2 sampleUV=centre+dir*(radius*sqrt(r))/uSize;
    if(all(lessThan(abs(sampleUV-.5),vec2(.499)))&&paneZ(sampleUV)>pane-.01){
      sum+=unpackLight(textureLod(tGlassColor,sampleUV,0.).rgb)*(1.-.75*r);
      weight+=1.-.75*r;
    }
    dir=turn*dir;
  }
  return sum/weight;
}
#endif
// Cook-Torrance single-scattering GGX. Light intensity is divided by pi
// at authoring time, cancelling Lambert's 1/pi and the pi in D.
float glintLimit=16.;
vec3 brushAxis=vec3(0.);
float coat=0.,coatRough=.12,brush=0.;
vec3 brdf(vec3 n,vec3 v,vec3 l,vec3 diffuse,vec3 f0,float rough) {
  float nl=sat(dot(n,l)), nv=max(.045,dot(n,v));
  vec3 h=normalize(l+v);
  float nh=sat(dot(n,h)),vh=sat(dot(v,h));
  float a=rough*rough,a2=a*a;
  float f=(nh*a2-nh)*nh+1.;
  float distribution=a2/max(1.e-6,f*f);
  float vis=.5/max(.002,nl*(nv*(1.-a)+a)+nv*(nl*(1.-a)+a));
  if(abs(brush)>.001){
    vec3 b=cross(n,brushAxis);
    float aspect=sqrt(1.-.91*abs(brush));
    vec2 axes=max(vec2(.003),vec2(a/aspect,a*aspect));
    vec2 halfSlope=vec2(dot(h,brushAxis),dot(h,b))/axes;
    float normD=dot(halfSlope,halfSlope)+nh*nh;
    distribution=1./max(1.e-7,axes.x*axes.y*normD*normD);
    vec3 lv=vec3(axes*vec2(dot(v,brushAxis),dot(v,b)),nv);
    vec3 ll=vec3(axes*vec2(dot(l,brushAxis),dot(l,b)),nl);
    vis=.5/max(.002,nl*length(lv)+nv*length(ll));
  }
  vec3 fresnel=mix(f0,vec3(1.),pow(1.-vh,5.));
  vec3 specular=distribution*vis*fresnel;
  vec3 base=diffuse*(1.-fresnel)+specular/(1.+specular/glintLimit);
  if(coat>.001){
    float c=coatRough*coatRough;
    float d=nh*nh*(c*c-1.)+1.;
    float g=.5/max(.002,nl*(nv*(1.-c)+c)+nv*(nl*(1.-c)+c));
    float cover=coat*(.04+.96*pow(1.-vh,5.));
    float shine=c*c*g*cover/max(1.e-7,d*d);
    base=base*(1.-cover)+shine/(1.+shine/glintLimit);
  }
  return base*nl;
}
#ifndef REFLECT_PASS
// Expanding capillary rings are attached to the wet surface in metres.
// Two staggered tilings let neighboring rings overlap at the cell edges.
vec3 impact(vec2 p,float time){
  vec2 cell=floor(p);
  vec3 h=fract(vec3(cell.xyx)*vec3(.1031,.103,.0973));
  h+=dot(h,h.yzx+33.33);
  h=fract((h.xxy+h.yzz)*h.zyx);
  float stamp=time+h.z;
  float t=fract(stamp);
  vec2 centre=.37+.26*fract(h.xy*17.+floor(stamp)*vec2(.743,.523));
  vec2 d=fract(p)-centre;
  float radius=length(d);
  float x=radius-(.025+.324*t);
  float band=1.-smoothstep(.0,.115,abs(x));
  float slope=sin(x*92.)*band*band*(1.-t)*(1.-t)*smoothstep(.0,.07,t);
  return vec3(d/max(.0001,radius)*slope,abs(slope));
}
// A radial packet, with shorter capillary waves trailing behind the crest.
// The CPU integrates propagation and damping once per impact.
vec2 disturbance(vec3 p){
  vec2 slope=vec2(0.);
  for(int i=0;i<uImpacts;i++){
    vec4 front=uFronts[i];
    vec3 dp=p-front.xyz;
    if(abs(dp.y)>.07)continue;
    float r=length(dp.xz);
    float d=r-front.w;
    if(abs(d+.052)>.24)continue;
    float fade=smoothstep(-.292,-.038,d)*(1.-smoothstep(.0,.188,d));
    float phase=d*(66.-81.*d);
    slope+=dp.xz/max(.043,r)*(sin(phase)*fade*.105*uHeights[i]);
  }
  return slope;
}
#endif
vec3 mirrorLight(bool lower,vec2 uv){
  return unpackLight(lower?textureLod(tPool,uv,0.).rgb:textureLod(tMirror,uv,0.).rgb);
}
vec3 reflected(bool lower,vec2 ripple,float rough){
  vec4 q=(lower?uPool:uMirror)*vec4(vP,1.);
  vec2 uv=q.xy/max(.01,q.w)*.5+.5;
  float border=smoothstep(.0,.04,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
  // Bound distortion to the guard band of the reflection window.
  vec2 distortion=clamp(ripple*max(.35,2.1/(1.+q.w*.23)),-.05,.05);
  vec2 duv=clamp(uv+distortion,.002,.998);
  vec3 value=mirrorLight(lower,duv);
  if(rough>.11){
    vec2 px=1./vec2(lower?textureSize(tPool,0):textureSize(tMirror,0));
    vec2 s=px*clamp((rough*rough-.009)*39.,.23,4.);
    vec2 a=s*vec2(.91,.42),b=s*vec2(-.42,.91);
    value=.28*value+.18*(mirrorLight(lower,duv+a)+mirrorLight(lower,duv-a)+
                         mirrorLight(lower,duv+b)+mirrorLight(lower,duv-b));
  }
  return value*border;
}
// Treat the two sides of a leaf separately. Only a fraction of the
// incident sunlight passes through it. Keep the brightest rim when the
// viewer looks towards the sun, with the same response in puddles.
vec3 leafResponse(float facing,vec3 view) {
  float towardSun=max(0.,dot(-view,uSun));
  float front=.62*max(0.,facing);
  float through=(.34+.23*towardSun*towardSun)*max(0.,-facing);
  return vec3(.78,.89,.83)*(front+through+.055);
}
float waterSunlight(vec3 source,float h){
  if(uShadows<=0.)return 1.;
  vec3 s=(uLightMatrix*vec4(source,1.)).xyz;
  float lit=1.;
  if(all(lessThan(abs(s-.5),vec3(.5)))){
    vec2 spread=(.023+.026*abs(h))/uShadowExtent.xy;
    vec3 a=vec3(spread*vec2(.89,.39),0.), b=vec3(spread*vec2(.39,-.89),0.);
    lit=.28*textureGrad(tShadow,s,vec2(0.),vec2(0.))+
        .18*(textureGrad(tShadow,s+a,vec2(0.),vec2(0.))+textureGrad(tShadow,s-a,vec2(0.),vec2(0.))+
             textureGrad(tShadow,s+b,vec2(0.),vec2(0.))+textureGrad(tShadow,s-b,vec2(0.),vec2(0.)));
  }
  if(uDynamic>0.){
    s=(uDynamicMatrix*vec4(source+uSun*uDynamic,1.)).xyz;
    if(all(lessThan(abs(s-.5),vec3(.5))))lit=min(lit,textureGrad(tDynamic,s,vec2(0.),vec2(0.)));
  }
  return mix(1.,lit,uShadows);
}
// Focus the existing illumination on real receivers. The tiles, walls
// and props carry a single field through every view of the interface.
void waterIllumination(vec3 n,vec3 gi,out float focused,out vec3 refractedLight,out vec3 bounce){
  focused=0.;
  refractedLight=vec3(0.);
  bounce=vec3(0.);
  if(uBasinCount==0)return;
  float pixel=length(fwidth(vP));
  int end=0;
  for(int i=0;i<uBasinCount;i++){
    vec4 pool=uBasin[i], light=uWaterLight[i], range=uWaterRange[i];
    int start=end;
    end=int(range.w);
    float h=light.x-vP.y;
    vec2 delta=vP.xz-pool.xy-.5*pool.zw;
    vec2 edge=abs(delta)-.5*pool.zw;
    float border=max(edge.x,edge.y);
    bool below=h>.012 && range.x>.03 && h<range.x+.19 && border<.018;
    bool above=h<-.02 && h>-light.y && n.y<.72 && border<.6-.49*h;
    if(!below&&!above)continue;
    vec2 origin=vP.xz+waterSlope(uSun)*(below?h:-h*.41);
    vec4 wave=uWaterMotion[i];
    float wavePhase=dot(origin,wave.xy)+wave.w;
    vec2 slope=wave.xy*wave.z*cos(wavePhase);
    for(int k=start;k<end;k++){
      vec4 front=uWaterFronts[k];
      vec2 diff=origin-front.xy;
      float r=length(diff), d=r-front.z;
      if(abs(d)<.48)
        slope+=diff/max(.06,r)*(.14*front.w*sin(d*17.)*(1.-smoothstep(.0,.48,abs(d))));
    }
    vec2 q=origin+min(2.2,abs(h))*slope;
    float motion=clamp(.24*abs(uWind)+.84*smoothstep(.0,.041,range.z)+length(slope)*2.,.0,1.);
    float scale=below?clamp(sqrt(1.75/max(.03,range.x)),.78,1.53):.64;
    float net=focusLines(q*scale,light.w,pixel*scale)*motion;
    // Sample aperture visibility where light meets the water, so a
    // nearby window or a passing shadow changes the illuminated region.
    vec2 src=clamp(origin,pool.xy,pool.xy+pool.zw);
    vec3 source=vec3(src.x,light.x+wave.z*sin(wavePhase)+.018,src.y);
    float aperture=1.-smoothstep(.0,.39+abs(h)*.22,length(src-origin));
    float sun=aperture*waterSunlight(source,h)*max(.0,uSun.y);
    if(below){
      float fade=smoothstep(.012,.26,h)*(1.-smoothstep(range.x+.02,range.x+.19,h));
      fade*=exp(-.51*h/range.y)*(1.-smoothstep(.0,.018,border));
      vec3 incoming=normalize(vec3(waterSlope(uSun),1.).xzy);
      float incidence=max(0.,dot(n,incoming));
      float beam=sun*dot(uEnergy,vec3(.2126,.7152,.0722));
      #ifdef WEBGPU
      vec4 grid=uFocusGrid[i];
      if(grid.w>0.){
        // The flux is measured at the authored bed depth. Crossfade to
        // the analytic field on a wall, in shade or at the pool rim.
        vec2 uv=(vP.xz-pool.xy)/pool.zw;
        vec2 margin=min(origin-pool.xy,pool.xy+pool.zw-origin);
        float coverage=smoothstep(.0,.08+.11*range.x,min(margin.x,margin.y));
        float match=1.-smoothstep(.03,.38,abs(h-range.x)/range.x);
        float footprint=pixel*max(grid.x/pool.z,grid.y/pool.w);
        float energy=waterFlux(uv,grid)-1.;
        float signal=energy>0.?energy/(1.+.39*energy):.64*energy;
        float projected=signal*(1.-smoothstep(1.7,7.,footprint));
        net=mix(net,projected,grid.w*match*coverage*smoothstep(.015,.64,beam));
      }
      #endif
      float gain=.91+1.43*beam/(1.+beam);
      focused+=light.z*net*fade*gain*(.53+.47*incidence);
      vec3 transmission=exp(-vec3(2.4,1.05,.82)*h/(range.y*incoming.y));
      refractedLight+=uEnergy*sun*transmission*(incidence*light.z*fade*.51*max(net,0.));
    }else{
      vec3 incoming=normalize(vec3(-.57*delta.x,h,-.57*delta.y));
      float reach=1.-smoothstep(.0,.6-.49*h,border);
      float gain=smoothstep(.02,.31,-h)*(1.-smoothstep(light.y*.5,light.y,-h));
      vec3 sourceLight=.94*gi+.17*uEnergy*sun;
      bounce+=max(0.,net)*light.z*sourceLight*reach*gain*max(.0,dot(n,incoming));
    }
  }
}
void main() {
  #ifdef REFLECT_PASS
  if(vP.y<uClip-.025||(vSurface.b>0.&&vP.y<uClip+.025))discard;
  #endif
  vec3 n=normalize(vN)*(gl_FrontFacing?1.:-1.);
  vec3 view=normalize(cameraPosition-vP);
  float dist=length(cameraPosition-vP);
  float layer=vPigment.a,fx=vSurface.a;
  bool leaf=fx==3.||fx==13., masonry=fx==4.||fx==11., lower=fx==2., water=fx==12.;
  bool horizontal=(fx==1.||lower||fx==9.||water)&&n.y>.95;
  bool physical=vMaps.w>.5;
  float vRelief=vMaps.x;
  vec3 du,dv;
  gradients(n,du,dv);
  vec2 dx=dFdx(vUV),dy=dFdy(vUV),stMap=vUV;
  #if !defined(REFLECT_PASS) && !defined(PANE) && !defined(CUTOUT)
  stMap=parallaxUV(view,n,du,dv,dx,dy,length(fwidth(vP)));
  #endif
  vec4 texel=textureGrad(tAlbedo,vec3(stMap,layer),dx,dy);
  #ifdef CUTOUT
    if(texel.a<.42)discard;
  #endif
  vec3 rgb=texel.rgb*vPigment.rgb;
  #ifdef CLOTH
    vec2 edgeUV=min(vUV,1.-vUV);
    float seam=1.-smoothstep(.007,.013,min(edgeUV.x,edgeUV.y));
    float hem=(1.-smoothstep(.006,.009,abs(edgeUV.y-.048)))+
              (1.-smoothstep(.001,.0035,abs(edgeUV.y-.064)));
    float trim=uTrim.w*clamp(seam+hem,0.,1.);
    vec2 weave=vUV*vec2(178.,284.);
    vec2 visibleThread=1.-smoothstep(vec2(.15),vec2(.55),fwidth(weave));
    float thread=dot(visibleThread,sin(6.283185*weave));
    float rib=pow(.5+.5*cos(vUV.x*39.*6.283185),7.)*visibleThread.x;
    rgb=mix(vPigment.rgb,uTrim.rgb,trim)*(1.+thread*.033+rib*.19);
    float fabricAlpha=mix(uFabric.a,1.,.68*trim+.25*max(rib,1.-sat(dot(view,n))));
  #endif
  float rough=vSurface.r,metal=vSurface.g;
  vec3 gi=incident(vP,n)*uGI;
  float rain=uClimate.y;
  float outside=0.;
  if(uClimate.w>.001||rain>.001){
    float top=coverAt(vP.xz+n.xz*.052);
    outside=smoothstep(-.097,-.015,vP.y-top);
    if(abs(n.y)<.7)outside=max(outside,.79*smoothstep(-.19,.0,vP.y-coverAt(vP.xz+n.xz*.61)));
  }
  float localFilm=horizontal&&!water?waterFilm(vP):-1.;
  float filmWater=localFilm<0.?outside*uClimate.w:smoothstep(.0,.21,localFilm);
  float lightFacing=dot(n,uSun);
  float direct=sunVisibility(vP,leaf?uSun:n,abs(lightFacing));
  if(uDynamic>0.){
    vec3 uvz=(uDynamicMatrix*vec4(vP+(uSun*.45+n*1.1)*uDynamic,1.)).xyz;
    if(all(lessThan(abs(uvz-.5),vec3(.5))))direct=min(direct,texture(tDynamic,uvz));
  }
  float visible=mix(1.,direct,uShadows);
  float focused;
  vec3 refractedLight,bounce;
  waterIllumination(n,gi,focused,refractedLight,bounce);
  gi+=bounce;
  #ifdef CLOTH
    // Broad backlighting and a grazing fibre sheen on both faces.
    gi+=uEnergy*visible*.21*max(.0,-lightFacing);
    gi+=vec3(.49,.53,.58)*pow(1.-sat(dot(view,n)),2.);
  #endif
  #ifdef REFLECT_PASS
  vec3 facing=leaf?leafResponse(lightFacing,view):vec3(max(0.,lightFacing));
  vec3 col=sq(rgb)*((gi+uEnergy*facing*visible)*max(.0,1.+focused)+refractedLight)*(1.-.26*filmWater);
  if(physical&&!leaf){
    // Both the planar mirror and the room captures see the same finish.
    // Broaden glints to the capture footprint and use irradiance for the
    // next bounce. Sampling another reflection here would feed back.
    vec3 mask=vec3(1.);
    if(vMaps.y>=0.)mask=textureGrad(tRelief,vec3(stMap,vMaps.y),dx,dy).rgb;
    if(vRelief>=0.){
      vec4 micro=textureGrad(tRelief,vec3(stMap,vRelief),dx,dy);
      if(micro.a<.986)rough=clamp((micro.a*255.-128.)/120.,.04,1.);
      n=microNormal(n,du,dv,(micro.xy*2.-1.)*vMicro.x);
    }
    metal*=mask.b;
    float film=mask.g*max(vFilm.x,filmWater);
    rough=clamp(mix(rough*vMicro.z,vFilm.w,film),.19,1.);
    coat=max(vCoat.x,film*.89);
    coatRough=max(.16,mix(vCoat.y,vFilm.w,film));
    glintLimit=4.;
    vec3 base=pow(max(vec3(0.),rgb*(1.-film*vFilm.z*(1.-metal))),vec3(2.2));
    vec3 diffuse=base*(1.-metal);
    vec3 spec=mix(vec3(dielectricF0(vCoat.w)),base,metal);
    vec3 directSun=uEnergy*visible*brdf(n,view,uSun,diffuse,spec,rough)*smoothstep(-.16,.025,lightFacing);
    col=(gi*(diffuse*(1.-spec)+spec*(1.-rough*.5))*mask.r+directSun)*max(.0,1.+focused)
       +refractedLight*diffuse*mask.r;
  }
  if(fx==6.)col+=sq(rgb)*4.;
  if(fx==14.)col+=sq(rgb)*uLamps;
  #ifdef CLOTH
  fragColor=vec4(packLight(col),fabricAlpha);
  #else
  fragColor=vec4(packLight(col),1.);
  #endif
  #elif defined(PANE)
  if(uPaneClip.z!=0.){
    bool nearSide=vP.y>=uPaneClip.x&&vP.y<uPaneClip.y;
    if(nearSide!=(uPaneClip.z>0.))discard;
  }
  // Two thin air/glass interfaces. The reflected field is parallax
  // corrected in the same room as the observer. Vary opacity along the
  // retaining seals and in thin vertical tracks left by rain.
  vec2 st=vec2(dot(vP.xz,vec2(n.z,-n.x)),vP.y);
  if(abs(n.y)>.94)st=vP.xz;
  vec3 scuffs=texture(tWeather,st*.28).rgb;
  vec3 streaks=texture(tWeather,st*vec2(.73,.074)).rgb;
  vec2 border=min(vUV,1.-vUV)/max(fwidth(vUV),vec2(.0001));
  float seal=min(border.x,border.y)*max(.0001,length(fwidth(vP))*.54);
  float edge=1.-smoothstep(.0,.08,seal+.047*(scuffs.b-.5));
  float dirt=smoothstep(.34,.79,dot(streaks,vec3(.11,.33,.18))+dot(scuffs,vec3(.10,.09,.19))+.25*edge);
  dirt*=vMicro.w;
  if(physical)rough=clamp(rough*vMicro.z,0.,1.);
  vec3 gn=normalize(n+vec3(scuffs.b-.5,scuffs.g-.5,streaks.g-.5)*(.012+.026*dirt));
  if(physical){
    gn=normalize(n+(gn-n)*vMicro.x);
    if(vMaps.x>=0.){
      vec4 micro=textureGrad(tRelief,vec3(stMap,vMaps.x),dx,dy);
      gn=microNormal(gn,du,dv,(micro.xy*2.-1.)*vMicro.x);
      if(micro.a<.986)rough=clamp(vMicro.z*(micro.a*255.-128.)/120.,.0,1.);
    }
  }
  float beads=0.;
  float paneMask=physical&&vMaps.y>=0.?textureGrad(tRelief,vec3(stMap,vMaps.y),dx,dy).g:1.;
  float paneRain=paneMask*(physical?max(rain,vFilm.x):rain);
  if(paneRain>.001&&dist<14.){
    float exposed=max(outside,smoothstep(-.17,.0,vP.y-coverAt(vP.xz-n.xz*.82)));
    vec2 g=st*vec2(13.,2.8);
    float lane=floor(g.x);
    float rate=.58+.35*sin(lane*13.);
    float phase=fract(g.y+uTime*rate+sin(lane*16.58)*87.);
    float across=fract(g.x)-.48-.12*sin(g.y*7.+lane*5.)-.09*sin(g.y*12.7+lane);
    vec2 drop=vec2(across,4.7*(phase-.26));
    float line=smoothstep(.22,.37,phase)*(1.-smoothstep(.38,.93,phase))*exp(-abs(across)*29.);
    float bead=1.-smoothstep(.032,.118,length(drop));
    beads=paneMask*(line*.4+bead)*max(rain*exposed,vFilm.x)*(1.-smoothstep(4.,14.,dist))*smoothstep(-.71,.26,sin(lane*47.6));
    gn=normalize(gn+(vec3(n.z,0.,-n.x)*across+vec3(0.,drop.y,0.))*beads*2.85);
  }
  float dew=0.;
  if(uExtinction>0.){
    dew=paneMask*smoothstep(.02,.53,moisture(vP).g);
    beads+=dew*smoothstep(.49,.71,scuffs.b)*.7;
  }
  float fresnel=.058+.83*pow(1.-sat(dot(view,gn)),5.)+.29*beads;
  float film=clamp(.022+dirt*(.12+rough*.38)+.12*edge+.41*dew,0.,.86);
  float opacity=fresnel+(1.-fresnel)*film;
  vec3 ray=reflect(-view,gn);
  vec3 reflectedPart=localReflection(vP,ray,.04+rough*(.35+.74*dirt));
  reflectedPart+=uEnergy*visible*pow(max(0.,dot(ray,uSun)),1100.)*1.1;
  vec3 paint=vPigment.rgb;
  vec3 scattered=(gi*.66+uEnergy*(.035+.045*abs(lightFacing))*visible)*mix(vec3(.71),paint,.65);
  if(uFlash>.001){
    vec3 d=uTorch-vP;
    float cone=smoothstep(.815,.989,dot(-normalize(d),uAim));
    scattered+=vec3(.52,.67,.81)*uFlash*cone*4./(3.83+dot(d,d));
  }
  vec3 radiance=fresnel*reflectedPart+film*(1.-fresnel)*scattered+gi*beads*.44;
  float gloss=.075;
  if(physical){
    float ior=vCoat.w;
    float nv=sat(dot(view,gn));
    float front=dielectricF0(ior);
    float single=front+(1.-front)*pow(1.-nv,5.);
    fresnel=sat(2.*single/(1.+single)+.16*beads);
    float haze=sat(vPane.w+.52*dew+.21*dirt);
    gloss=sat(rough+.48*haze);
    reflectedPart=roomRadiance(vP,ray,gloss,gi);
    reflectedPart+=uEnergy*visible*pow(max(0.,dot(ray,uSun)),mix(1580.,48.,gloss))*(1.-gloss);
    float path,bent;
    vec3 background=throughPane(view,gn,ior,sat(.73*rough*rough+haze*haze),beads,path,bent);
    // Beer-Lambert attenuation. The tint describes the transmission
    // colour at the authored absorption distance in metres.
    vec3 tint=pow(clamp(rgb,vec3(.0001),vec3(1.)),vec3(2.2*path/vPane.z));
    float scatter=sat((1.-vPane.x)+dirt*.22+haze*.24+edge*vMicro.w*.15);
    vec3 trans=tint*(1.-fresnel)*(1.-scatter);
    // Preserve straight-through blending for overlapping clear panes.
    // Only displaced or frosted rays need the opaque snapshot.
    float straight=min(trans.r,min(trans.g,trans.b))*(1.-bent);
    opacity=max(.001,1.-straight);
    radiance=fresnel*reflectedPart+(trans-straight)*background+
       (1.-fresnel)*scatter*scattered+gi*beads*.21;
  }
  fragColor=vec4(packLight(radiance/opacity),opacity);
  #ifdef INSPECT
    // The pane writes its own distance because it does not own opaque depth.
    // Alpha 1 replaces the underlying receiver even on blended glass.
    inspection=uChannel<0 ? vec4(encodeSurface(gn),log2(1.+max(0.,dot(cameraPosition-vP,uCamera[2].xyz)))/6.,1.) : uChannel==5?vec4(visualize(fresnel*reflectedPart),min(1.,opacity*2.7)):vec4(0.);
    if(physical){
      if(uChannel==2)inspection=vec4(gn*.5+.5,1.);
      if(uChannel==6)inspection=vec4(vec3(gloss),1.);
      if(uChannel==12)inspection=vec4(vec3(max(dew,max(paneMask*vFilm.x,beads))),1.);
    }
  #endif
  #ifdef DIFFUSE
    // A pane does not take part in diffuse transport. Carry its optical
    // response to the hybrid pass in the same attachment instead.
    bounceMaterial=vec4(gloss,fresnel,0.,physical?1.:0.);
  #endif
  #else
  // Finite-radius visibility is shared across all lighting states. Static
  // props carry occlusion in the otherwise unused component of lightUV.
  float occlusion=vLM.x>0.?textureLod(tContact,vec2(vLM.x,vLM.y*uContactScale),0.).r:(vLM.y<.5?vLM.y*2.:0.);
  float local=sat(occlusion*uAO);
  float accessibility=max(.092,1.-local*(1.55-.55*local));
  vec3 geometric=n;
  // A subpixel sliver of iron at grazing incidence can catch an entire
  // solar highlight. Limit its energy using the pixel footprint in metres.
  vec3 footprint=fwidth(vP);
  float area=dot(footprint,footprint);
  if(fx==5.)glintLimit=clamp(.00188/(area+.0001),.027,16.);
  vec2 weatherUV=vec2(vP.x+vP.z*.39,vP.z+vP.x*.21+vP.y*.87);
  if(abs(n.y)<.8)weatherUV=vec2(vP.x+vP.z+vP.y*.034,vP.y+.07*vP.z);
  vec3 weather=texture(tWeather,weatherUV*.126).rgb;
  vec3 grit=texture(tWeather,weatherUV*.386+vec2(.41,.21)).rgb;
  vec4 detail=textureGrad(tRelief,vec3(stMap,max(0.,vRelief)),dx,dy);
  vec3 masks=vec3(1.);
  if(vMaps.y>=0.)masks=textureGrad(tRelief,vec3(stMap,vMaps.y),dx,dy).rgb;
  metal*=masks.b;
  vec3 relief=detail.xyz;
  if(vRelief>=0. && detail.a<.986)rough=clamp((detail.a*255.-128.)/120.,.04,1.);
  rough=clamp(rough*vMicro.z,0.,1.);
  float bump=vRelief<0.?0.:vMicro.x;
  if(!physical&&fx==8.)bump=.12;
  if(!physical&&fx==10.)bump=.33;
  vec2 slopes=(relief.xy*2.-1.)*bump;
  n=microNormal(geometric,du,dv,slopes);
  if(uDirectional && uDirectionGain>0. && vLM.x>0. && vRelief>=0.)
    gi=directionalRadiance(vLM,geometric,n)*uGI+bounce;
  float height=mix(.5,relief.b,step(0.,vRelief));
  float chip=smoothstep(.56,.81,grit.y*.72+weather.r*.35+grit.z*.24);
  float aging=vMicro.w;
  if(masonry&&aging>.0){
    float plinth=1.-smoothstep(.0,1.48+weather.g*1.6,vP.y+.3);
    vec2 streakUV=weatherUV*vec2(.225,.029);
    vec2 stain=texture(tWeather,streakUV).rg;
    float mark=smoothstep(.48,.79,weather.r*.46+stain.y*.34+grit.z*.31+.12*plinth);
    float grime=clamp(.17+plinth*.33+mark*.48+chip*.2-.11*height,0.,.86);
    rgb*=mix(vec3(1.),mix(vec3(1.12,1.10,1.07),vec3(.38,.34,.29),grime),aging);
    if(fx==11.){
      rgb*=mix(vec3(1.),vec3(.39,.50,.29),aging*smoothstep(.53,.9,stain.r*.55+weather.g*.32+grit.z*.33)*plinth);
    }
    rough+=aging*.27*grime;
  } else if(fx==5.||fx==10.){
    float oxide=aging*(1.-smoothstep(.22,.62,height))*(fx==5.?1.:.53*chip);
    rough=mix(rough,.85,oxide);
    metal*=1.-oxide*.84;
    rgb=mix(rgb,vec3(.39,.205,.078)*(.7+grit.b),oxide*.37);
  } else if(fx==7.) {
    rgb*=mix(1.,.77+.34*weather.b,aging);
  } else if(fx==9.) {
    rgb*=mix(vec3(1.),mix(vec3(.48,.53,.27),vec3(1.14,1.01,.92),smoothstep(.35,.68,weather.r)),aging);
  }
  // A thin dark film reaches exposed stone and leaves first. Puddles
  // then expand along the same low spots used by the CPU water field.
  float saturation=physical?masks.g*max(vFilm.x,filmWater):filmWater;
  rgb*=1.-saturation*(physical?vFilm.z*(1.-metal):leaf?.063:.145);
  rough=mix(rough,physical?vFilm.w:max(.12,rough*.43),saturation*(physical?.63:.84));
  float wet=0.;
  vec2 ripple=vec2(0.);
  if(horizontal&&water){
    vec2 waves=texture(tWeather,vP.xz*vec2(.085,.18)+uTime*vec2(.014,.007)).gb;
    waves+=texture(tWeather,vP.zx*vec2(.055,.107)-uTime*vec2(.007,.013)).gb;
    ripple=(waves-1.)*.012;
    n=normalize(vec3(ripple.x,1.,ripple.y));
    wet=uRain*vSurface.b;
    rough=.12;
  }else if(horizontal) {
    float soil=weather.r*.4+weather.g*.29+grit.r*.22+grit.b*.18+(1.-height)*.09;
    if(fx!=9.)rgb*=mix(vec3(1.),mix(vec3(1.06,1.035,1.),vec3(.32,.276,.215),smoothstep(.38,.8,soil)),aging);
    vec2 poolUV=vec2(vP.x+.27*vP.z,vP.z-vP.x*.16)*.083;
    vec3 tide=texture(tWeather,poolUV+vec2(.2,.07)).rgb;
    float level=.59*tide.r+.24*tide.g+.13*grit.y+.08*grit.b+.075*height;
    float edge=(lower?.577:(fx==9.?.712:.655))-filmWater*(fx==9.?.142:.104);
    wet=uRain*vSurface.b*smoothstep(edge-.025,edge+.042,level);
    float damp=smoothstep(edge-.15,edge+.04,level);
    if(physical){
      // Standing water fills recesses first. Local runoff raises the
      // meniscus above persistent patches and leaves a damp fringe.
      float supply=localFilm<0.?filmWater:localFilm;
      float coverage=max(vFilm.y,supply);
      float depth=level+.075-.15*height+.56*coverage;
      float pools=smoothstep(.82,.9,depth)*smoothstep(.0,.1,coverage);
      float flooded=localFilm<0.?0.:smoothstep(.07,.88,localFilm+.19*(.5-height));
      wet=uRain*vSurface.b*masks.g*max(max(pools,flooded),.38*vFilm.x);
      damp=uRain*masks.g*max(flooded,smoothstep(.7,.89,depth)*smoothstep(.0,.06,coverage));
    }else if(localFilm>=0.){
      wet=uRain*vSurface.b*smoothstep(.08,.94,localFilm+.19*(.5-height));
      damp=smoothstep(.005,.35,localFilm);
    }
    rgb*=1.-damp*(physical?vFilm.z*(1.-saturation)*(1.-metal):.37);
    vec2 waves=texture(tWeather,vP.xz*.19+uTime*vec2(.002,.003)).gb-.5;
    ripple=(clamp(slopes,-.8,.8)*(.017-.014*wet)+waves*(lower?.0072:.005)+.003*(grit.xy-.5))*vMaps.z;
    n=normalize(mix(n,normalize(vec3(ripple.x,1.,ripple.y)),wet*.993));
    rough=mix(rough,physical?vFilm.w:.115,wet);
  }
  float spray=0.;
  if(horizontal&&outside*rain>.001&&wet>.025&&dist<21.){
    float energy=outside*wet*rain*(1.-smoothstep(8.,21.,dist))*vMaps.z;
    vec3 waves=impact(vP.xz*2.31,uTime*1.824)+impact(vP.xz*3.47+11.52,uTime*2.43);
    vec2 tilt=waves.xy*(.146*energy);
    spray=waves.z*energy;
    n=normalize(n+vec3(tilt.x,0.,tilt.y));
    vec2 axis=uCamera[0].xz;
    ripple+=vec2(dot(tilt,axis),dot(tilt,vec2(axis.y,-axis.x)))*.129;
    ripple+=vec2(grit.rg-.5)*energy*.019;
  }
  if(uImpacts>0&&wet>.012) {
    vec2 wave=disturbance(vP)*wet*vMaps.z;
    n=normalize(n+vec3(wave.x,0.,wave.y));
    vec2 axis=uCamera[0].xz;
    ripple+=vec2(dot(wave,axis),dot(wave,vec2(axis.y,-axis.x)))*.32;
  }
  // Match the specular lobe to subpixel normal variance. Otherwise a single
  // scanned bump can alternate between peak and zero on successive frames.
  vec3 nx=dFdx(n),ny=dFdy(n);
  float variance=min(.126,.19*(dot(nx,nx)+dot(ny,ny)));
  rough=clamp(sqrt(rough*rough+variance)+(grit.b-.5)*.11*aging,physical?.053:.095,1.);
  coat=max(vCoat.x,max(wet,saturation)*.89);
  if(!physical)coat=0.;
  coatRough=clamp(sqrt(mix(vCoat.y*vCoat.y,vFilm.w*vFilm.w,max(wet,saturation))+variance),.052,1.);
  vec3 axis=vCoat.z<0.?dv:du;
  axis-=n*dot(axis,n);
  if(physical&&dot(axis,axis)>1.e-10){
    brushAxis=normalize(axis);
    brush=vCoat.z*(1.-wet);
  }
  vec3 albedo=pow(max(rgb,vec3(0.)),vec3(2.2));
  vec3 diffuse=albedo*(1.-metal*(physical?1.:.9));
  vec3 f0=mix(vec3(physical?dielectricF0(vCoat.w):.034),albedo,metal);
  float ao=vRelief<0.?1.:mix(.62,1.05,smoothstep(.11,.6,height));
  if(physical)ao=masks.r*mix(1.,ao,.48);
  vec3 color=gi*vec3(.86,.95,1.23)*(diffuse+.45*f0)*(ao*accessibility*(.9+.2*weather.b));
  if(physical)color=gi*diffuse*(1.-f0)*ao*accessibility*(1.-coat*.04);
  vec3 response=leaf?albedo*leafResponse(lightFacing,view)
                    :brdf(n,view,uSun,diffuse,f0,rough)*smoothstep(-.16,.025,lightFacing);
  vec3 sunlight=response*uEnergy*visible;
  color+=sunlight;
  color*=max(.0,1.+focused);
  color+=refractedLight*diffuse*ao*accessibility;
  vec3 reflectedPart=vec3(0.);
  if(fx==6.)color+=albedo*2.5;
  if(fx==14.)color+=albedo*uLamps;
  if(physical&&!leaf&&(rough<.89||coat>.001||metal>.001)){
    float facing=sat(dot(n,view));
    float grazing=pow(1.-facing,5.);
    vec3 ray=reflect(-view,n);
    float visibility=clamp(pow(max(.001,facing+ao*accessibility),exp2(-16.*rough-1.))-1.+ao*accessibility,0.,1.);
    vec3 fresnel=mix(f0,max(vec3(1.-rough),f0),grazing);
    float coatF=coat*(.04+.96*grazing);
    float gloss=mix(rough,coatRough,coat*(1.-metal));
    vec3 environment=roomRadiance(vP,ray,gloss,gi);
    if(abs(brush)>.02 && uRoomCount>0){
      vec3 spread=brushAxis*(rough*rough*abs(brush)*1.7);
      environment=.5*environment+.25*(roomRadiance(vP,normalize(ray+spread),gloss,gi)
        +roomRadiance(vP,normalize(ray-spread),gloss,gi));
    }
    reflectedPart=environment*visibility*(fresnel*(1.-coatF)*(1.-rough*rough*.65)+coatF);
    color+=reflectedPart;
  }else if(!physical&&uRoomCount>0&&!horizontal&&!leaf&&rough<.69){
    float facing=sat(dot(n,view));
    vec3 specColor=f0+(max(vec3(1.-rough),f0)-f0)*pow(1.-facing,5.);
    float weight=(1.-smoothstep(.21,.69,rough))*(.36+.44*metal);
    vec3 reflectedLight=localReflection(vP,reflect(-view,n),rough);
    reflectedPart=specColor*reflectedLight*(weight*ao*accessibility);
    color+=reflectedPart;
  }
  if(uFlash>.001){
    vec3 d=uTorch-vP;
    float d2=max(dot(d,d),.03);
    vec3 l=d*inversesqrt(d2);
    float cone=dot(-l,uAim);
    float pen=smoothstep(.81,.951,cone);
    float center=smoothstep(.92,.997,cone);
    vec4 c=uTorchMatrix*vec4(vP+n*.009,1.);
    vec3 st=c.xyz/max(.001,c.w);
    vec3 cp=st-vec3(0.,0.,.00032+.00045*(1.-sat(dot(l,n))));
    vec2 spread=vec2(1.13,.53)/vec2(textureSize(tTorch,0));
    float visibility=.4*texture(tTorch,cp)+.15*(
      texture(tTorch,cp+vec3(spread,0.))+texture(tTorch,cp-vec3(spread,0.))+
      texture(tTorch,cp+vec3(spread.y,-spread.x,0.))+texture(tTorch,cp-vec3(spread.y,-spread.x,0.)));
    float corona=exp(-abs(cone-.954)*240.)*.062+.052*exp(-abs(cone-.895)*280.);
    float brightness=(pen*.56+center*.44+corona)*visibility;
    color+=brdf(n,view,l,diffuse,f0,rough)*vec3(.705,.884,1.08)*brightness*uFlash*46./(3.83+d2);
  }
  for(int i=0;i<uLightCount;i++) {
    vec3 d=uPoints[i].xyz-vP;
    float d2=dot(d,d),r=uPoints[i].w;
    if(d2<r*r){
      float a=1.-d2/(r*r);
      color+=brdf(n,view,d*inversesqrt(max(d2,1.e-7)),diffuse,f0,rough)*uColors[i]*(a*a/(.3+d2))*max(.0,1.+focused);
    }
  }
  vec2 gaps=abs(uPlanes-vP.y);
  if(horizontal&&wet>.008&&min(gaps.x,gaps.y)<.029){
    vec3 reflection=reflected(gaps.y<gaps.x,ripple,physical?rough:0.);
    float fresnel=water?.33+.65*pow(1.-sat(dot(view,n)),2.2):.073+.88*pow(1.-sat(dot(view,n)),3.45);
    if(physical){
      float glancing=pow(1.-sat(dot(view,n)),4.);
      fresnel=mix(.036+.91*glancing,1.,metal);
      reflection*=mix(vec3(1.),albedo,metal*(1.-glancing));
      color=max(vec3(.0),color-reflectedPart*wet);
    }
    color=mix(color,reflection,wet*fresnel);
    reflectedPart=reflection*wet*fresnel;
  }
  color+=spray*gi*vec3(.17,.21,.25);
  color*=1.-.72*local*local;
  #ifdef INSPECT
    vec3 channel=visualize(gi);
    if(uChannel==1)channel=rgb;
    if(uChannel==2)channel=n*.5+.5;
    if(uChannel==3)channel=visualize(sunlight);
    if(uChannel==4)channel=vec3(visible);
    if(uChannel==5)channel=visualize(reflectedPart);
    if(uChannel==6)channel=vec3(rough);
    if(uChannel==7)channel=(vLM.x>0.?vec3(.39,.92,.84):vec3(1.,.51,.22))*(.21+visualize(gi)*.94);
    if(uChannel==8)channel=vec3(1.-accessibility);
    if(uChannel==11)channel=vec3(metal);
    if(uChannel==12)channel=vec3(max(wet,saturation));
    if(uChannel==13)channel=vec3(coat);
    float glancing=pow(1.-sat(dot(n,view)),4.);
    // The lobe visible in reflections can be smoother than the base.
    float tracedRough=mix(rough,min(rough,coatRough),coat);
    float mask=(1.-smoothstep(.19,.62,tracedRough))*(.089+.49*metal+.31*glancing);
    if(horizontal)mask=mix(mask,.154+.31*glancing,wet);
    if(leaf||fx==14.||fx==6.||water)mask=0.;
    inspection=uChannel<0?vec4(encodeSurface(n),mask,min(tracedRough,.9)):vec4(channel,1.);
  #endif
  #ifdef DIFFUSE
    // Retain the conductor tint for nearby reflections. The non-metal
    // fraction suppresses reflected glints as indirect light sources
    // and multiplies the receiving albedo in the hybrid pass.
    vec3 receiver=albedo*(1.-f0)*ao*accessibility;
    vec3 tint=mix(receiver,albedo,metal);
    if(fx==6.||fx==14.)tint=vec3(0.);
    bounceMaterial=vec4(sqrt(clamp(tint,0.,1.)),1.-metal);
  #endif
  // History based on camera motion cannot track independently moving
  // models. Keep their coverage in the existing scene alpha channel.
  float stable=vLM.x==0.&&vLM.y>.5?0.:1.;
  #ifdef MOTION
    velocity=vec4(0.);
    if(vPreviousClip.w>.001){
      vec2 prior=vPreviousClip.xy/vPreviousClip.w*.5+.5;
      vec2 here=gl_FragCoord.xy/uSize+uSubpixel;
      velocity=vec4(prior-here,vPreviousClip.w,1./gl_FragCoord.w);
    }
  #endif
  #ifdef CLOTH
    if(uFabric.a<1.)stable=fabricAlpha;
  #endif
  fragColor=vec4(packLight(color),stable);
  #endif
}
