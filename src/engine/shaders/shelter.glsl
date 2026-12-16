uniform highp sampler2D tShelter;
uniform highp vec4 uCover;
uniform highp vec2 uCoverHeight,uRoofScale;
highp float coverAt(highp vec2 p) {
  highp vec2 uv=(p-uCover.xy)*uCover.zw;
  if(uCoverHeight.y==0.||any(greaterThan(abs(uv-.5),vec2(.5))))return -10000.;
  highp vec2 rg=textureLod(tShelter,uv*uRoofScale,0.).rg;
  highp float h=dot(rg,vec2(1.,256.))/257.;
  return h==0.?-10000.:uCoverHeight.x+h*uCoverHeight.y;
}
