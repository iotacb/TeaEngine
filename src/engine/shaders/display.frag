precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tResolved;
uniform vec2 uSize;
uniform vec4 uSensor;
uniform float uTime,uGrain,uVignette;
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
  c+=clamp(detail*.59,vec3(-.043),vec3(.045));
  float vig=1.-uVignette*(.062*r2+.235*smoothstep(1.20,1.96,r2));
  c*=max(.05,vig);
  vec2 q=abs(s)-vec2(.936,.905);
  float edge=smoothstep(-.028,.018,length(max(q,0.))-.099);
  c*=1.-edge*uVignette;
  float signal=clamp(dot(c,vec3(.2126,.7152,.0722)),0.,1.);
  c+=filmGrain(uTime)*(uGrain+uSensor.z*sqrt(.08+signal)*(1.-signal));
  fragColor=vec4(c,1.);
}
