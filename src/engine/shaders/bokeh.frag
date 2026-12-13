precision highp float;
precision highp sampler2D;

in vec2 coord;
uniform vec2 uSize;
uniform float uPhase;
uniform sampler2D tNegative;
out vec4 fragColor;

void main() {
  vec4 center=textureLod(tNegative,coord,0.);
  float limit=limitRadius(uSize);
  float c=(2.*center.a-1.)*limit;
  vec3 central=unpackLight(center.rgb);
  // A foreground aperture disc can extend beyond the object's silhouette.
  // Estimate its reach from larger footprints of the signed-radius image.
  float probe=clamp(log2(limit*.208),0.,4.);
  vec2 dp=vec2(limit*.38)/uSize;
  float a=min(textureLod(tNegative,coord+dp,probe).a,textureLod(tNegative,coord-dp,probe).a);
  float b=min(textureLod(tNegative,coord+dp*vec2(-1,1),probe).a,textureLod(tNegative,coord+dp*vec2(1,-1),probe).a);
  float reach=max(abs(c),max(0.,1.-2.*min(a,b))*limit);
  if(reach<.65){
    fragColor=vec4(center.rgb,0.);
    return;
  }
  // An equal-area golden-angle disc rotates between temporal samples.
  float phi=6.2831853*fract(uPhase+.27*fract(dot(floor(gl_FragCoord.xy),vec2(.75487767,.56984029))));
  vec2 dir=vec2(cos(phi),sin(phi));
  const mat2 rotation=mat2(-.737368879,.675490294,-.675490294,-.737368879);
  float spacing=reach*inversesqrt(float(PUPIL_TAPS));
  float lod=max(0.,log2(max(.01,spacing*.52)));
  vec3 nearSum=vec3(0.), farSum=vec3(0.);
  float nearWeight=0.,farWeight=0.,coverage=0.;
  float edge=max(1.,.51*spacing);
  for(int i=0;i<PUPIL_TAPS;i++){
    float r=sqrt((float(i)+.33)/float(PUPIL_TAPS))*reach;
    vec2 uv=coord+dir*(r/uSize);
    vec4 sampleColor=textureLod(tNegative,uv,lod);
    dir=rotation*dir;
    float radius=(2.*sampleColor.a-1.)*limit;
    vec3 incoming=unpackLight(sampleColor.rgb);
    // Keep an in-focus railing out of the distant light field. Nearer
    // out-of-focus surfaces are integrated as a separate layer of film.
    float back=smoothstep(-edge,edge,min(c,radius)-r);
    float front=smoothstep(-edge,edge,-radius-r)*smoothstep(.15,1.3,-radius);
    farSum+=back*incoming; farWeight+=back;
    nearSum+=front*incoming;nearWeight+=front;
    coverage+=front*min(8.,reach*reach/max(1.,radius*radius));
  }
  vec3 distant=farWeight>.03?farSum/max(.03,farWeight):central;
  vec3 nearColor=nearSum/max(.001,nearWeight);
  float opacity=min(1.,coverage*(1.12/float(PUPIL_TAPS)));
  opacity=max(opacity,smoothstep(.35,2.1,-c)*smoothstep(.0,.32,nearWeight));
  fragColor=vec4(packLight(mix(distant,nearColor,opacity)),opacity);
}
