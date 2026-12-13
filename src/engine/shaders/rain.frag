precision highp float;
in vec2 vShape;
flat in vec4 vColor;
layout(location=0) out vec4 fragColor;
#ifdef INSPECT
layout(location=1) out vec4 inspection;
#endif
void main(){
  float mask=(1.-smoothstep(.0,.98,abs(vShape.x)))*smoothstep(0.,.13,vShape.y)*(1.-smoothstep(.18,1.,vShape.y));
  float alpha=mask*vColor.a;
  if(alpha<.006)discard;
  fragColor=vec4(packLight(vColor.rgb),alpha);
  #ifdef INSPECT
  inspection=vec4(0.);
  #endif
}
