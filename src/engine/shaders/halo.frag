precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tBloom;
uniform vec2 uSize;
out vec4 fragColor;

// Resolve the wide, low-frequency halo at a quarter of display resolution.
// Each tap spans several pixels even at the sharpest level.
vec3 bloom(float lod) {
  vec2 d=exp2(lod)/uSize*2.33;
  return (textureLod(tBloom,coord+vec2(-d.x,d.y),lod).rgb+textureLod(tBloom,coord-d,lod).rgb+
          textureLod(tBloom,coord+d,lod).rgb+textureLod(tBloom,coord+vec2(d.x,-d.y),lod).rgb)*.25;
}
void main() {
  vec3 glow=bloom(.7)*.29+bloom(2.2)*.34+bloom(3.86)*.23+bloom(5.25)*.14;
  fragColor=vec4(glow,1.);
}
