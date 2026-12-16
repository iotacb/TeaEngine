uniform highp sampler3D tVapour;
uniform highp vec3 uVapourMin,uVapourScale,uVapourTint;
uniform highp float uExtinction;
highp vec2 moisture(highp vec3 p) {
  highp vec3 q=(p-uVapourMin)*uVapourScale;
  highp vec3 s=clamp(min(q,1.-q)*16.,0.,1.);
  return textureLod(tVapour,q,0.).rg*(s.x*s.y*s.z);
}
