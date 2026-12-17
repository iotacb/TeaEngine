precision highp float;
in vec3 light;
#ifdef WEBGPU
in vec2 vPoint;
#endif
layout(location=0) out vec4 fragColor;
#ifdef INSPECT
layout(location=1) out vec4 inspection;
#endif
void main(){
  #ifdef INSPECT
  inspection=vec4(0.);
  #endif
  #ifdef WEBGPU
  vec2 p=vPoint*2.-1.;
  #else
  vec2 p=gl_PointCoord*2.-1.;
  #endif
  float glow=1.-smoothstep(.0,.936,dot(p,p));
  fragColor=vec4(packLight(light*glow),1.);
}
