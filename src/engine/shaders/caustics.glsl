// Horizontal distance back to the entry point per metre of depth.
// The tangential component of the incident ray is preserved by Snell's law.
vec2 waterSlope(vec3 sun) {
  return sun.xz*inversesqrt(1.333*1.333-dot(sun.xz,sun.xz));
}

// Each wave contributes curvature in its own direction. The eigenvalues
// of the resulting 2x2 matrix describe the compression of a thin bundle
// of rays. A fold forms when either projected width approaches zero.
// Filter it over a finite footprint rather than dividing by zero.
float focusLines(vec2 p,float t,float footprint) {
  vec2 q=p+.094*sin(p.yx*2.7+.83*sin(t*vec2(.73,.59)))
          +.043*sin(p*4.9-p.yx*3.1+sin(t*vec2(-.9,1.1)));
  q+=.019*sin(q.yx*11.7+q*7.9+1.6*sin(vec2(1.02,-.87)*t));
  vec4 a=cos(q.x*vec4(7.7,2.1,5.8,-6.8)+q.y*vec4(1.4,8.2,6.1,4.7)
             +vec4(.7,4.1,2.1,5.7)+1.28*sin(t*vec4(.89,.71,-.54,-.84)+vec4(2.,0.,4.,5.)));
  vec4 b=cos(q.x*vec4(11.9,-4.3,9.3,1.3)+q.y*vec4(-3.4,9.8,8.7,12.3)
             +vec4(1.,5.,4.,.2)+1.07*sin(t*vec4(1.13,-1.23,.86,.97)+vec4(0.,3.,5.,2.)));
  float xx=dot(a,vec4(.89,.06,.36,.51))+dot(b,vec4(.45,.09,.19,.01));
  float zz=dot(a,vec4(.03,.85,.4,.24))+dot(b,vec4(.04,.47,.17,.4));
  float xz=dot(a,vec4(.16,.22,.38,-.35))+dot(b,vec4(-.13,-.2,.18,.04));
  float mean=.5*(xx+zz);
  float split=length(vec2(.5*(xx-zz),xz));
  vec2 width=abs(vec2(.86-mean)+vec2(-split,split));
  float blur=.095+min(.64,footprint*3.8);
  vec2 ridge=1./(1.+width*width/(blur*blur));
  float focus=(ridge.x+ridge.y)*(.105/blur);
  // Subtract the average for this footprint. Filtering a distant pool
  // should preserve its base exposure as the individual lines disappear.
  return (focus-.191+.081*blur)*(1.-smoothstep(.06,.27,footprint));
}

// Irregular, moving and open shores use the already lit colour of the
// actual depth sample. A dark surface cannot generate light on its own.
vec3 focusBed(vec3 color,vec3 p,float h,vec3 sun,vec3 energy,float t,float amount,float footprint){
  if(h<=.012||amount<=0.)return color;
  float lines=focusLines(p.xz+h*waterSlope(sun),t,footprint);
  float light=dot(energy,vec3(.2126,.7152,.0722));
  float gain=amount*smoothstep(.012,.29,h)*(.22+.57*light/(light+1.6));
  return color*max(.0,1.+gain*lines);
}
