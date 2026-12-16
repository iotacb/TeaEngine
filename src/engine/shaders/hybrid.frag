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
// A miss leaves the box-projected room / horizontal reflection untouched.
// A hit can contain a moving actor including its current light and shadow.
void main(){
  vec4 scene=textureLod(tScene,coord,0.);
  fragColor=scene;
  vec4 info=texelFetch(tInspection,ivec2(gl_FragCoord.xy),0);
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
      vec2 spread=vec2(1./uSize)*clamp(rough*rough*hi*14./max(.3,-q.z),.14,3.);
      vec3 nearby=unpackLight(textureLod(tScene,uv,0.).rgb)*.4;
      for(int k=0;k<4;k++){
        vec2 d=(vec2(k&1,k>>1)*2.-1.)*spread;
        nearby+=unpackLight(textureLod(tScene,uv+d,0.).rgb)*.15;
      }
      float w=clamp(strength*confidence*uHybrid,0.,.82);
      vec3 here=unpackLight(scene.rgb);
      fragColor=vec4(packLight(mix(here,nearby,w)),scene.a);
      return;
    }
    lo=s;
    s+=stepLength;
    stepLength*=1.143;
  }
}
