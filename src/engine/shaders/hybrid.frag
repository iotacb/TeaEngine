precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tScene,tDepth,tInspection;
uniform mat4 uCamera;
uniform vec2 uLens,uSize,uNearFar,uSubpixel;
uniform float uHybrid,uPhase;
out vec4 fragColor;

float depthAt(vec2 uv) {
  float d=textureLod(tDepth,uv,0.).x;
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,d);
}
vec2 project(vec3 p) {return .5-.5*p.xy/(p.z*uLens)-uSubpixel;}
vec3 unpackN(vec2 p) {
  vec2 e=p*2.-1.;
  vec3 n=vec3(e,1.-dot(abs(e),vec2(1.)));
  n.xy+=mix(vec2(1.),vec2(-1.),step(vec2(0.),e))*max(0.,-n.z);
  return normalize(n);
}
#ifdef WEBGPU
uniform sampler2D tBounce,tBounceMaterial;
uniform float uScreenBounce;
// Bilateral reconstruction before applying the full-resolution albedo.
// A thin rail or the edge of a window must not tint the geometry behind it.
vec3 localLight(ivec2 pixel,float depth){
  ivec2 limit=textureSize(tBounce,0)-1;
  vec3 sum=vec3(0.);
  float total=0.;
  float inverseWidth=1./(.023+depth*.014);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    ivec2 q=clamp(pixel/2+ivec2(i,j),ivec2(0),limit);
    vec4 sampleLight=texelFetch(tBounce,q,0);
    vec2 gap=vec2(2*q+1-pixel)*.5;
    float dz=(sampleLight.a-depth)*inverseWidth;
    float w=exp2(-.85*dot(gap,gap)-dz*dz);
    sum+=w*sampleLight.rgb;
    total+=w;
  }
  vec4 albedo=texelFetch(tBounceMaterial,pixel,0);
  return albedo.rgb*albedo.rgb*(albedo.a*uScreenBounce/max(.35,total))*sum;
}
#endif
// A miss leaves the box-projected room / horizontal reflection untouched.
// A hit can contain a moving actor including its current light and shadow.
void main(){
  vec4 scene=textureLod(tScene,coord,0.);
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  vec4 info=texelFetch(tInspection,pixel,0);
  #ifdef WEBGPU
  if(uScreenBounce>0.&&info.a>.0&&info.a<.95){
    float z=depthAt(coord);
    if(z<26.)scene.rgb+=localLight(pixel,z);
  }
  #endif
  fragColor=scene;
  if(uHybrid<=0.)return;
  bool pane=info.w>.96;
  if(!pane && (info.b<.014||info.a<.004))return;
  float depth=pane?exp2(info.z*6.)-1.:depthAt(coord);
  if(depth>32.||depth<.04)return;
  vec3 p=vec3((2.*(coord+uSubpixel)-1.)*uLens,-1.)*depth;
  vec3 n=transpose(mat3(uCamera))*unpackN(info.rg);
  vec3 v=normalize(p);
  float angle=-dot(v,n);
  if(angle<.012)return;
  float strength=pane?.116+.57*pow(1.-angle,3.):info.b;
  float rough=pane?.075:info.a;
  vec3 tint=vec3(1.);
  #ifdef WEBGPU
  vec4 surface=texelFetch(tBounceMaterial,pixel,0);
  if(pane&&surface.a>.5){
    // Use the same two air/glass interfaces as the pane itself.
    // Avoid superimposing a sharp image on a frosted window.
    rough=surface.r;
    strength=surface.g*(1.-smoothstep(.15,.64,rough));
    if(strength<.006)return;
  }
  if(!pane&&surface.a<.999){
    float conductor=(1.-surface.a)*(1.-pow(1.-angle,5.));
    tint=mix(vec3(1.),surface.rgb*surface.rgb,conductor);
  }
  #endif
  vec3 dir=reflect(v,n);
  float scale=max(.019,.004*depth);
  vec3 origin=p+n*scale;
  float jitter=fract(uPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float stepLength=max(.047,depth*.022),lo=0.,s=scale+stepLength*(.68+.54*jitter);
  bool clear=false;
  for(int i=0;i<SSR_STEPS;i++){
    vec3 q=origin+dir*s;
    if(q.z>=-uNearFar.x || s>17.)return;
    vec2 uv=project(q);
    if(any(greaterThan(abs(uv-.5),vec2(.498))))return;
    float dz=-q.z-depthAt(uv);
    if(dz<0.)clear=true;
    if(clear && dz>=0.){
      // Reject the back of a discontinuity. Refine the first crossing in
      // view space, where the tolerance has the same units as the scene.
      float hi=s;
      for(int k=0;k<5;k++){
        float m=.5*(lo+hi);
        vec3 test=origin+dir*m;
        if(-test.z>depthAt(project(test)))hi=m;else lo=m;
      }
      q=origin+dir*hi;
      uv=project(q);
      float thick=.065+.018*depth+.014*hi;
      float error=abs(-q.z-depthAt(uv));
      if(error>thick||hi<scale*2.)return;
      float edge=max(abs(uv.x-.5),abs(uv.y-.5));
      float confidence=(1.-smoothstep(.365,.495,edge))*(1.-smoothstep(.3,1.,error/thick));
      confidence*=1.-smoothstep(6.,17.,hi);
      float footprint=rough*rough*hi/max(.3,-q.z);
      vec2 spread=vec2(1./uSize)*clamp(footprint*14.,.14,3.);
      #ifdef WEBGPU
      // Approximate the reflection cone in screen pixels. Drop hits
      // broader than our filter in favour of the rough room capture.
      float radius=footprint*uSize.y*.105/uLens.y;
      confidence*=1.-smoothstep(5.,29.,radius);
      spread=clamp(radius,.14,6.)/uSize;
      #endif
      vec3 nearby=unpackLight(textureLod(tScene,uv,0.).rgb)*.4;
      for(int k=0;k<4;k++){
        vec2 d=(vec2(k&1,k>>1)*2.-1.)*spread;
        nearby+=unpackLight(textureLod(tScene,uv+d,0.).rgb)*.15;
      }
      float w=clamp(strength*confidence*uHybrid,0.,.82);
      vec3 here=unpackLight(scene.rgb);
      fragColor=vec4(packLight(mix(here,nearby*tint,w)),scene.a);
      return;
    }
    lo=s;
    s+=stepLength;
    stepLength*=1.143;
  }
}
