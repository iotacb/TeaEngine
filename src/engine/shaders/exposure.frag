precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tBloom,tPrev,tDepth;
uniform float uDelta,uAuto,uFlare;
uniform vec4 uMeter;
uniform vec2 uSize,uLens,uNearFar;
uniform vec3 uSun;
uniform mat4 uCamera;
out vec4 fragColor;

// The visible fraction of the sun is constant across the whole image.
// Estimate it here, once per frame, even when eye adaptation is disabled.
float sunDisk(){
  if(uFlare<=0.)return 0.;
  vec3 sun=transpose(mat3(uCamera))*uSun;
  vec2 src=sun.xy/(-sun.z*uLens);
  if(max(abs(src.x),abs(src.y))>=1.)return 0.;
  vec2 center=src*.5+.5;
  vec2 stepUV=vec2(.0024)*vec2(uSize.y/uSize.x,1.);
  float visibility=0.;
  for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
    if(x*x+y*y>4)continue;
    float z=textureLod(tDepth,center+stepUV*vec2(x,y),0.).x;
    float distance=uNearFar.x/mix(uNearFar.y,uNearFar.x,z);
    visibility+=smoothstep(.495,.87,distance);
  }
  return visibility/13.;
}
float atSpot(vec2 offset) {
  vec2 p=vec2(.5)+offset*clamp(min(uSize.x,uSize.y)*.005,2.,8.)/uSize;
  float d=textureLod(tDepth,p,0.).x;
  return mix(1./uNearFar.x,1./uNearFar.y,d);
}
vec2 focusSpot(vec2 prev) {
  if(uOptics.x<=0.)return vec2(0.);
  if(uOptics.z>0.)return writeFocus(uOptics.z);
  float old=readFocus(prev);
  if(old>0. && uOptics.w>.5)return prev;
  // Median of a five-tap cross rejects a single wire, dust speck or gap.
  float a=atSpot(vec2(-1,0)), b=atSpot(vec2(1,0));
  float c=atSpot(vec2(0,1)), d=atSpot(vec2(0,-1));
  float x=max(min(a,b),min(c,d)), y=min(max(a,b),max(c,d));
  float aim=clamp(atSpot(vec2(0.)),min(x,y),max(x,y));
  aim=min(aim,min(8.,1./(uOptics.y+.01)));
  // A bounded rack in dioptres, shared by every pixel and every still sample.
  float t=old<.0001?1.:1.-exp(-uDelta*18.);
  return writeFocus(mix(old,aim,t));
}
void main() {
  float logLum=textureLod(tBloom,vec2(.5),12.).a/.09375-8.;
  if(uMeter.x>0.){
    float lod=log2(max(1.,min(uSize.x,uSize.y)*.03125));
    float inner=0.;
    for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
      vec2 uv=vec2(.5)+vec2(i,j)*.114;
      inner+=textureLod(tBloom,uv,lod).a;
    }
    logLum=mix(logLum,inner/(9.*.09375)-8.,uMeter.y);
  }
  float desired=mix(1.,clamp(.096/exp2(logLum),.56,4.8),uAuto);
  vec4 last=texture(tPrev,vec2(.5));
  float previous=last.r*4.;
  float t=previous<.005?1.:1.-exp(-uDelta*(desired<previous?3.5:1.55));
  float exposure=mix(previous,desired,t);
  // A fixed response per stop avoids instant changes when looking
  // towards a bright opening from a dark room.
  if(uMeter.x>0. && previous>.005){
    float k=1.-exp(-uDelta*(desired<previous?uMeter.z:uMeter.w));
    exposure=exp2(mix(log2(previous),log2(max(.001,desired)),k));
  }
  fragColor=vec4(exposure*.25,sunDisk(),focusSpot(previous<.005?vec2(0.):last.ba));
}
