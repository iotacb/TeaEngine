precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tResolved;
uniform vec2 uSize;
uniform vec4 uSensor;
uniform float uTime,uGrain,uVignette;
uniform float uHeadroom;
#ifdef INSPECT
uniform float uDivider;
#endif
out vec4 fragColor;
void main(){
  vec2 s=(coord-.5)*2.;
  float r2=dot(s,s);
  #ifdef INSPECT
  vec2 uv=coord;
  if(coord.x<uDivider){
    fragColor=vec4(texture(tResolved,uv).rgb,1.);
    return;
  }
  #else
  vec2 uv=coord+(.5-coord)*(uSensor.x*r2);
  #endif
  vec3 c=texture(tResolved,uv).rgb;
  if(uSensor.y!=0.){
    vec2 spread=uSensor.y*s*r2/uSize;
    c.rb=vec2(texture(tResolved,uv+spread).r,texture(tResolved,uv-spread).b);
  }
  vec2 d=1./uSize;
  vec3 a=texture(tResolved,uv+vec2(d.x,0.)).rgb;
  vec3 b=texture(tResolved,uv-vec2(d.x,0.)).rgb;
  vec3 e=texture(tResolved,uv+vec2(0.,d.y)).rgb;
  vec3 f=texture(tResolved,uv-vec2(0.,d.y)).rgb;
  vec3 detail=c-(a+b+e+f)*.25;
  #ifdef WEBGPU
  // Sharpen low-contrast textures while avoiding halos across a bright
  // window frame. Use a single gain for all three colour channels.
  vec3 lo=min(c,min(min(a,b),min(e,f)));
  vec3 hi=max(c,max(max(a,b),max(e,f)));
  vec3 luma=vec3(.2126,.7152,.0722);
  float contrast=dot(hi-lo,luma)/max(.09,dot(hi,luma));
  float gain=mix(.73,.18,smoothstep(.18,.93,contrast));
  vec3 cap=min(.37*(hi-lo)+.002,vec3(.054));
  c+=clamp(detail*gain,-cap,cap);
  #else
  c+=clamp(detail*.59,vec3(-.043),vec3(.045));
  #endif
  float vig=1.-uVignette*(.062*r2+.235*smoothstep(1.20,1.96,r2));
  c*=max(.05,vig);
  vec2 q=abs(s)-vec2(.936,.905);
  float edge=smoothstep(-.028,.018,length(max(q,0.))-.099);
  c*=1.-edge*uVignette;
  float signal=clamp(dot(c,vec3(.2126,.7152,.0722)),0.,1.);
  c+=filmGrain(uTime)*(uGrain+uSensor.z*sqrt(.08+signal)*(1.-signal));
  c=clamp(c,0.,pow(uHeadroom,1./2.2));
  #ifdef WEBGPU
  // The lens and history work in Tea's graded gamma space. Match the
  // extended sRGB transfer curve above diffuse white so the headroom
  // control bounds actual linear radiance. Leave the SDR grade intact.
  if(uHeadroom>1.){
    vec3 extended=1.055*pow(max(c,vec3(1.)),vec3(2.2/2.4))-.055;
    c=mix(c,extended,greaterThan(c,vec3(1.)));
  }
  #endif
  fragColor=vec4(c,1.);
}
