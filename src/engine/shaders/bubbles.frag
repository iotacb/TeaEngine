precision highp float;
uniform mat4 uCamera;
uniform vec3 uSun,uEnergy,uSky,uHorizon;
in vec2 vUV;
in float vFade;
layout(location=0) out vec4 fragColor;
#ifdef INSPECT
layout(location=1) out vec4 inspection;
#endif
void main(){
  float d=dot(vUV,vUV);
  float footprint=fwidth(vUV.x);
  float aa=clamp(fwidth(d),.02,.52);
  if(d>=1.)discard;
  vec3 n=vec3(vUV,sqrt(1.-d));
  vec3 ray=mat3(uCamera)*reflect(vec3(0.,0.,-1.),n);
  float rim=smoothstep(.32,.85,d);
  float arc=smoothstep(.54,.84,d)*(1.-smoothstep(.88,1.,d));
  float glint=pow(max(.0,dot(ray,uSun)),45.)+pow(max(.0,dot(n,vec3(-.44,.52,.73))),32.);
  vec3 c=mix(vec3(.012,.029,.045),uHorizon*.76+.33*uSky,smoothstep(.22,.61,ray.y));
  c+=arc*vec3(.55,.78,.85)+(.41*uEnergy+2.*uHorizon)*glint;
  float sparkle=smoothstep(.12,.76,footprint);
  c+=sparkle*(uHorizon+.12*uEnergy)*(.72+.47*n.z);
  float opacity=clamp(.13+.67*rim+.92*glint,.0,.97)*(1.-smoothstep(1.-aa,1.,d))*vFade;
  fragColor=vec4(packLight(c),min(.98,opacity+sparkle*vFade*.52));
  #ifdef INSPECT
    inspection=vec4(0.);
  #endif
}
