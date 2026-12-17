precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform highp sampler2D tDepth;
uniform sampler2D tDeveloped,tLast;
#ifdef WEBGPU
uniform sampler2D tVelocity;
#endif
uniform mat4 uReproject;
uniform vec2 uSize,uLens,uNearFar;
uniform float uBlend;
uniform bool uStill,uFineHistory;
// Separable Catmull-Rom. The central two coefficients are positive,
// so the sampler can combine them into one bilinear fetch per axis.
vec3 cubicHistory(vec2 uv) {
  vec2 texel=uv*uSize;
  vec2 center=floor(texel-.5)+.5;
  vec2 f=texel-center;
  vec2 a=f*(-.5+f*(1.-.5*f));
  vec2 b=1.+f*f*(-2.5+1.5*f);
  vec2 c=f*(.5+f*(2.-1.5*f));
  vec2 d=.5*f*f*(f-1.);
  vec2 middle=b+c;
  vec2 p[3]=vec2[3]((center-1.)/uSize,(center+c/middle)/uSize,(center+2.)/uSize);
  vec2 w[3]=vec2[3](a,middle,d);
  vec3 sum=vec3(0.);
  for(int j=0;j<3;j++)for(int i=0;i<3;i++)
    sum+=w[i].x*w[j].y*textureLod(tLast,vec2(p[i].x,p[j].y),0.).rgb;
  return sum;
}
out vec4 fragColor;

vec3 toYCoCg(vec3 v){
  return vec3(.25*v.r+.5*v.g+.25*v.b,.5*(v.r-v.b),.5*v.g-.25*(v.r+v.b));
}
vec3 toRGB(vec3 v){
  return vec3(v.x+v.y-v.z,v.x+v.z,v.x-v.y-v.z);
}
void main(){
  float d=texture(tDepth,coord).r;
  float z=uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,d);
  float logZ=log2(1.+z)/log2(1.+uNearFar.y);
  vec4 developed=texture(tDeveloped,coord);
  vec3 now=developed.rgb;
  // A photograph has a frozen simulation. All samples correspond exactly,
  // including detail on moving actors and partially transparent surfaces.
  if(uStill){
    fragColor=vec4(mix(now,texelFetch(tLast,ivec2(gl_FragCoord.xy),0).rgb,uBlend),1.);
    return;
  }
  vec3 point=vec3((coord*2.-1.)*uLens,-1.)*z;
  vec4 q=uReproject*vec4(point,1.);
  vec2 uv=q.xy/max(q.w,.001)*.5+.5;
  bool actor=false,fluid=false;
  #ifdef WEBGPU
  if(developed.a<.75&&uFineHistory){
    // The moving actor can be covered later by the water pass. Match
    // its stored eye depth before using the per-fragment previous pose.
    vec4 motion=textureLod(tVelocity,coord,0.);
    fluid=abs(developed.a-.5)<.01;
    actor=!fluid&&motion.z>.001&&abs(motion.w-z)<max(.001,z*.0014);
    if(actor){
      uv=coord+motion.xy;
      q.w=motion.z;
    }
  }
  #endif
  if(developed.a<.75&&!actor&&!fluid){
    fragColor=vec4(now,0.);
    return;
  }
  if(uBlend<.001||q.w<=.001||max(abs(uv.x-.5),abs(uv.y-.5))>.49999){
    fragColor=vec4(now,logZ);
    return;
  }
  vec4 old=textureLod(tLast,uv,0.);
  float delta=abs(old.a-log2(1.+q.w)/log2(1.+uNearFar.y));
  float speed=length((uv-coord)*uSize);
  float moving=smoothstep(.04,1.3,speed);
  // Depth boundaries are unstable under projection jitter. Preserve static
  // silhouettes and reject mismatched history progressively as the eye moves.
  float confidence=1.-moving*smoothstep(.005,.028,delta);
  vec3 current=toYCoCg(now);
  vec3 lo=current,hi=current,sum=current,second=current*current,cardinal=vec3(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    if(i==0&&j==0)continue;
    vec3 n=toYCoCg(textureLod(tDeveloped,coord+vec2(i,j)/uSize,0.).rgb);
    lo=min(lo,n);hi=max(hi,n);sum+=n;second+=n*n;
    if(i==0||j==0)cardinal+=n;
  }
  vec3 mean=sum/9.;
  vec3 sigma=sqrt(abs(second/9.-mean*mean));
  vec3 extent=max(vec3(.045,.017,.017),sigma*mix(2.4,1.6,moving));
  vec3 pad=mix(vec3(.058,.024,.024),vec3(.012,.006,.006),moving);
  lo=max(lo,mean-extent)-pad;
  hi=min(hi,mean+extent)+pad;
  vec3 history=clamp(toYCoCg(old.rgb),lo,hi);
  if(uFineHistory){
    vec3 cubic=toYCoCg(speed>.06?cubicHistory(uv):old.rgb);
    vec3 center=(lo+hi)*.5;
    vec3 halfRange=max((hi-lo)*.5,vec3(.001));
    vec3 relative=abs(cubic-center)/halfRange;
    float excess=max(relative.x,max(relative.y,relative.z));
    history=center+(cubic-center)/max(1.,excess);
    // Newly uncovered geometry can change even with a stationary eye.
    float unstable=max(smoothstep(.006,.026,delta),smoothstep(1.7,4.7,excess));
    confidence*=1.-.91*unstable;
    confidence*=1.-.52*smoothstep(.09,.4,abs(cubic.x-current.x)-sigma.x);
  }
  #ifdef WEBGPU
  if(uFineHistory){
    // Bright glints and refracted images need a much shorter history
    // than static grout. Measure relative change so HDR and dark water
    // react on the same scale without clipping the highlights to white.
    float swing=abs(toYCoCg(old.rgb).x-current.x);
    float relative=max(0.,swing-.66*sigma.x)/max(.085,abs(current.x));
    confidence*=1.-.91*smoothstep(.15,.83,relative);
    if(fluid)confidence*=.54*(1.-smoothstep(.035,.22,swing));
    if(actor)confidence*=1.-smoothstep(14.,55.,speed);
  }
  #endif
  float weight=uBlend*confidence*mix(1.,actor?.76:.53,moving)*step(.006,old.a);
  // A changing view exposes new edges with no useful history. Reconstruct
  // a broader footprint from samples already used for the variance bounds.
  float radius=moving*(.174+.221*smoothstep(.038,.37,sigma.x));
  current=mix(current,cardinal*.25,radius*(uFineHistory?.51:1.));
  fragColor=vec4(toRGB(mix(current,history,weight)),logZ);
}
