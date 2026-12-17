precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tScene,tHalo,tAir,tDepth,tExposure,tBokeh;
uniform vec2 uSize,uLens,uNearFar,uAirSize,uBlur;
uniform vec3 uSun,uFog,uEnergy;
uniform float uExposure,uDensity,uBloom,uFlash,uFlare,uContrast,uSplit,uShafts;
uniform float uHeadroom;
uniform bool uLinearStill;
uniform sampler2D tLast;
uniform float uBlend;
uniform mat4 uCamera,uLightMatrix;
uniform highp sampler2DShadow tShadow;
uniform float uPhase;
uniform vec4 uSensor;
uniform vec4 uMedium;
uniform vec3 uDive;
// Integrate only the part of the ray inside the simulated volume.
vec3 scatterMist(vec3 c,vec3 ray,float distanceToSurface){
  vec3 start=uCamera[3].xyz;
  vec3 v=ray*uVapourScale;
  vec3 inv=1./(v+mix(vec3(-1.e-7),vec3(1.e-7),step(vec3(0.),v)));
  vec3 lo=(uVapourMin-start)*uVapourScale*inv;
  vec3 hi=lo+inv;
  vec3 a=min(lo,hi),b=max(lo,hi);
  float nearD=max(0.,max(a.x,max(a.y,a.z)));
  float farD=min(distanceToSurface,min(b.x,min(b.y,b.z)));
  if(farD<=nearD)return c;
  float stride=(farD-nearD)/float(MIST_STEPS);
  float seed=fract(uPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 p=start+ray*(nearD+seed*stride);
  vec3 sum=vec3(0.);
  float trans=1.;
  for(int s=0;s<MIST_STEPS;s++){
    float cloud=moisture(p).x;
    if(cloud>.001){
      float covered=1.-exp(-cloud*uExtinction*stride);
      vec3 l=(uLightMatrix*vec4(p,1.)).xyz;
      float sun=textureGrad(tShadow,l,vec2(0.),vec2(0.));
      vec3 illumination=vec3(.16)+uEnergy*sun*.17+vec3(uFlash*1.83/(2.4+dot(start-p,start-p)));
      sum+=uVapourTint*illumination*(covered*trans);
      trans*=1.-covered;
    }
    p+=ray*stride;
  }
  return c*trans+sum;
}
#ifdef INSPECT
uniform sampler2D tInspection;
uniform float uDivider;
uniform int uChannel;
#endif
out vec4 fragColor;
float sat(float v){return clamp(v,0.,1.);}
float depth(vec2 p){
  float z=textureLod(tDepth,p,0.).x;
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,z);
}

vec3 bilateralAir(vec2 uv,float z) {
  vec2 pixel=uv*uAirSize-.5;
  vec2 c=(floor(pixel)+.5)/uAirSize;
  vec2 t=fract(pixel);
  vec3 total=vec3(0.);float w=0.;
  for(int i=0;i<4;i++){
    vec2 o=vec2(i&1,i>>1);
    vec4 a=textureLod(tAir,c+o/uAirSize,0.);
    float dz=abs(a.b*54.-min(z,54.));
    vec2 k=mix(1.-t,t,o);
    float wt=k.x*k.y/(.1+dz*dz*14.);
    total+=a.rga*wt;w+=wt;
  }
  return total/max(w,1.e-9);
}
vec3 imageAt(vec2 uv){return unpackLight(texture(tScene,uv).rgb);}
#ifdef MOBILE_AA
uniform mat4 uReproject;
uniform bool uStill;
vec4 combine(vec3 current,vec3 point,float stable,float support){
  if(stable<.75)return vec4(current,0.);
  float logZ=log2(1.-point.z)/log2(1.+uNearFar.y);
  vec4 p=uReproject*vec4(point,1.);
  vec2 uv=.5+.5*p.xy/max(p.w,.001);
  if(uBlend<.001||p.w<=.001||max(abs(uv.x-.5),abs(uv.y-.5))>.49999)return vec4(current,logZ);
  vec4 old=textureLod(tLast,uv,0.);
  float dz=abs(old.a-log2(1.+p.w)/log2(1.+uNearFar.y));
  float speed=length((uv-coord)*uSize);
  float motion=smoothstep(.02,.85,speed);
  float confidence=1.-mix(.24,1.,motion)*smoothstep(.004,.024,dz);
  vec3 difference=old.rgb-current;
  float change=dot(abs(difference),vec3(.299,.587,.114));
  confidence*=step(.006,old.a)*(1.-(1.-support)*smoothstep(.064,.31,change));
  float limit=mix(.72,.18,motion);
  vec3 delta=clamp(difference,vec3(-limit),vec3(limit));
  return vec4(current+delta*confidence*uBlend,logZ);
}
vec3 spatialAA(vec2 uv,vec3 base,out float support) {
  // Estimate edge coverage on a bounded radiance interval so a sliver of
  // sky cannot erase a dark mullion. Resolve the middle of the pixel in
  // motion and progressively rely on jittered samples at rest.
  vec2 px=1./uSize;
  vec3 c=base;
  vec3 n=imageAt(uv+vec2(0.,px.y)),s=imageAt(uv-vec2(0.,px.y));
  vec3 w=imageAt(uv-vec2(px.x,0.)),e=imageAt(uv+vec2(px.x,0.));
  const float k=.45;
  c=c/(k+c); n=n/(k+n);s=s/(k+s);w=w/(k+w);e=e/(k+e);
  const vec3 luma=vec3(.299,.587,.114);
  vec4 y=vec4(dot(n,luma),dot(s,luma),dot(w,luma),dot(e,luma));
  float peak=max(max(y.x,y.y),max(y.z,y.w));
  float floorY=min(min(y.x,y.y),min(y.z,y.w));
  float center=dot(c,luma);
  support=smoothstep(.04,.31,max(center,peak)-min(center,floorY));
  vec2 grad=abs(y.xz-y.yw);
  float diagonal=min(grad.x,grad.y)/(.013+max(grad.x,grad.y));
  float contrast=smoothstep(.058,.54,(peak-floorY)/(.13+peak));
  float radius=mix(.28,.087,smoothstep(.38,.86,uBlend));
  float weight=radius*(.54+.62*contrast+.42*diagonal);
  vec3 a=mix(c,(n+s+w+e)*.25,weight);
  return k*a/max(vec3(.0001),1.-a);
}
#endif
vec3 film(vec3 x){
  // Highlight shoulder with a little desaturation at the top stop.
  float y=dot(x,vec3(.2126,.7152,.0722));
  x=mix(x,vec3(y),smoothstep(1.8,12.,y)*.38);
  vec3 outColor=(x*(2.36*x+.13))/(x*(2.28*x+.76)+.125);
  outColor=pow(max(outColor,vec3(.0)),vec3(uContrast));
  outColor=clamp(outColor,0.,1.);
  if(uHeadroom>1.){
    // Extend only the shoulder. The toe and mid-grey stay at their SDR
    // levels. A common luminance gain preserves coloured lamp highlights.
    float room=uHeadroom-1.;
    float excess=max(.0,y-.65);
    float radiance=excess*excess/(.9+excess);
    vec3 gain=x/max(.001,max(x.r,max(x.g,x.b)));
    outColor+=gain*(room*radiance/(room+radiance));
  }
  return pow(outColor,vec3(1./2.2));
}
void main(){
  vec2 uv=coord;
  float z=depth(uv);
  vec3 view=vec3((uv*2.-1.)*uLens,-1.);
  vec3 ray=mat3(uCamera)*normalize(view);
  float dist=min(58.,z*length(view));
  float towards=max(0.,dot(ray,uSun));
  vec3 air=bilateralAir(uv,z);
  vec3 beam=air.b*vec3(.705,.884,1.08)*(46.*uFlash*uDensity*.213*uShafts);
  #ifdef INSPECT
    if(coord.x<uDivider){
      vec3 diagnostic=texture(tInspection,uv).rgb;
      if(uChannel==8)diagnostic=vec3(air.g*(1.-diagnostic.r));
      if(uChannel==9)diagnostic=sqrt(air.r*vec3(6.,4.5,2.7)+beam*8.);
      if(uChannel==10)diagnostic=vec3(log2(1.+z)/log2(1.+uNearFar.y));
      fragColor=vec4(diagnostic,1.);
      return;
    }
  #endif
  float transmittance=exp(-uDensity*dist);
  vec4 scene=texture(tScene,uv);
  vec3 color=unpackLight(scene.rgb);
  #ifdef MOBILE_AA
    float support=1.;
    if(!uStill)color=spatialAA(uv,color,support);
  #endif
  if(dot(uBlur,uBlur)>1.e-7){
    vec2 b=uBlur;
    color=(color+imageAt(uv+b*.25)+imageAt(uv-b*.25)+imageAt(uv+b*.55)+imageAt(uv-b*.55))*.2;
  }
  color*=mix(1.,air.g,.94);
  vec4 meter=texture(tExposure,vec2(.5));
  if(uOptics.x>0.){
    vec4 blurred=textureLod(tBokeh,uv,0.);
    float radius=discRadius(1./z,readFocus(meter.ba));
    float opacity=max(blurred.a,smoothstep(.55,2.1,abs(radius)));
    color=mix(color,unpackLight(blurred.rgb),opacity);
  }
  vec3 gold=uEnergy*.136;
  float phase=.083+.409*pow(towards,4.)+.91*pow(towards,18.);
  color=mix(uFog,color,transmittance)+gold*phase*air.r*(46.*uDensity*1.72);
  color+=beam;
  if(uExtinction>0.)color=scatterMist(color,ray,dist);
  if(uMedium.w>0.){
    // Opaque geometry and the underside of a wave both write depth.
    // Absorb only along the segment between the eye and that first hit.
    vec3 p=uCamera[3].xyz+dist*ray;
    float h=uDive.x-p.y;
    color=focusBed(color,p,h,uSun,uEnergy,uDive.z,uDive.y,2.*uLens.y*z/uSize.y);
    float opticalLength=dist/uMedium.w;
    vec3 transmission=exp(-vec3(2.42,1.04,.78)*opticalLength);
    vec3 inscatter=uMedium.rgb*(.16+.065*uEnergy+.19*towards);
    color=mix(inscatter,color,transmission);
  }
  if(uLinearStill){
    // Accumulate radiance before exposure, glare and the display curve.
    // 65504 is the largest finite positive sample in a HALF channel.
    color=clamp(color,0.,65504.);
    if(uBlend>0.)color=mix(color,texelFetch(tLast,ivec2(gl_FragCoord.xy),0).rgb,uBlend);
    fragColor=vec4(color,1.);
    return;
  }
  color+=texture(tHalo,uv).rgb*uBloom*10.;
  vec2 optical=meter.rg;
  if(uFlare*optical.g>0.){
    vec3 sun=transpose(mat3(uCamera))*uSun;
    vec2 src=sun.xy/(-sun.z*uLens);
    vec2 d=(uv*2.-1.-src)*vec2(uSize.x/uSize.y,1.);
    float a=atan(d.y,d.x);
    float occlusion=optical.g;
    float beams=pow(max(0.,cos(10.*a+.32)),48.)/(1.+135.*dot(d,d));
    color+=uFlare*occlusion*gold*(beams*2.8+.045/(.02+39.*dot(d,d)));
  }
  float exposure=uExposure*optical.r*4.;
  color*=exposure;
  color/=1.+max(vec3(0.),color)*uSensor.w;
  color=film(color);
  // Cool the shadows without lifting pure black. Let the hottest highlights
  // cross display white while retaining chroma through the midtones.
  float y=dot(color,vec3(.2126,.7152,.0722));
  color=mix(color,vec3(y),.052*uSplit);
  color+=vec3(-.007,.003,.026)*uSplit*smoothstep(0.,.16,y)*(1.-smoothstep(.16,.42,y));
  color*=1.+.083*uSplit*smoothstep(.57,.98,y);
  #ifdef MOBILE_AA
    if(uStill)fragColor=vec4(mix(color,texelFetch(tLast,ivec2(gl_FragCoord.xy),0).rgb,uBlend),1.);
    else fragColor=combine(color,view*z,scene.a,support);
  #else
    fragColor=vec4(color,scene.a);
  #endif
}
