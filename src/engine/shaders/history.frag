precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform highp sampler2D tDepth;
uniform sampler2D tDeveloped,tLast;
uniform mat4 uReproject;
uniform vec2 uSize,uLens,uNearFar;
uniform float uBlend;
uniform bool uStill;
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
  if(developed.a<.75){
    fragColor=vec4(now,0.);
    return;
  }
  vec3 point=vec3((coord*2.-1.)*uLens,-1.)*z;
  vec4 q=uReproject*vec4(point,1.);
  vec2 uv=q.xy/max(q.w,.001)*.5+.5;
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
  float weight=uBlend*confidence*mix(1.,.53,moving)*step(.006,old.a);
  // A changing view exposes new edges with no useful history. Reconstruct
  // a broader footprint from samples already used for the variance bounds.
  float radius=moving*(.174+.221*smoothstep(.038,.37,sigma.x));
  current=mix(current,cardinal*.25,radius);
  fragColor=vec4(toRGB(mix(current,history,weight)),logZ);
}
