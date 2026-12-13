precision highp float;
precision highp sampler2D;

in vec2 coord;
uniform vec2 uSize,uNearFar;
uniform sampler2D tScene,tDepth,tAir,tExposure;
out vec4 fragColor;

void main(){
  // Half-size sensor image. Resolve color and signed radius together so a
  // near edge cannot acquire the disc size of a bright window behind it.
  vec2 stepUV=vec2(.5)/uSize;
  float focus=readFocus(texture(tExposure,vec2(.5)).ba);
  float limit=limitRadius(uSize);
  vec3 radiance=vec3(0.);
  float weight=0.,maximum=-limit,minimum=limit;
  vec4 radii;
  for(int i=0;i<4;i++){
    vec2 uv=coord+(vec2(i&1,i>>1)*2.-1.)*stepUV;
    float depth=textureLod(tDepth,uv,0.).x;
    float dia=mix(1./uNearFar.x,1./uNearFar.y,depth);
    float r=clamp(discRadius(dia,focus),-limit,limit);
    radii[i]=r;minimum=min(minimum,r);maximum=max(maximum,r);
  }
  float selected=abs(minimum)>abs(maximum)?minimum:maximum;
  for(int i=0;i<4;i++){
    vec2 uv=coord+(vec2(i&1,i>>1)*2.-1.)*stepUV;
    float w=1./(1.+abs(radii[i]-selected));
    radiance+=unpackLight(textureLod(tScene,uv,0.).rgb)*w;
    weight+=w;
  }
  float ao=mix(1.,textureLod(tAir,coord,0.).g,.94);
  fragColor=vec4(packLight(radiance*(ao/weight)),.5+.5*selected/limit);
}
