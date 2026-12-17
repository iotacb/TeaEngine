precision highp float;
precision highp sampler2D;
precision highp sampler2DShadow;
in vec2 coord;
uniform vec2 uLens, uSize, uNearFar;
uniform mat4 uCamera,uLightMatrix,uTorchMatrix;
uniform vec3 uAim,uTorch;
uniform float uFlash;
uniform sampler2D tDepth,tScene;
uniform bool uCascade;
uniform sampler2DShadow tShadow,tTorch;
uniform float uAO,uShafts,uDensity,uPhase;
uniform vec2 uSubpixel;
out vec4 fragColor;
float depth(vec2 p){
  float z=texture(tDepth,p).x;
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,z);
}
vec3 reconstruct(vec2 uv){
  return vec3(((uv+uSubpixel)*2.-1.)*uLens,-1.)*depth(uv);
}
float occlusion(vec3 p,vec2 pixel,float jitter) {
  vec2 du=vec2(1./uSize.x,0.),dv=vec2(0.,1./uSize.y);
  vec3 l=p-reconstruct(pixel-du),r=reconstruct(pixel+du)-p;
  vec3 b=p-reconstruct(pixel-dv),t=reconstruct(pixel+dv)-p;
  vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
  float total=0.;
  float phi=jitter*6.2831853;
  vec2 axis=vec2(cos(phi),sin(phi));
  float radius=clamp(.24/(-p.z*uLens.y),.004,.15);
  for(int k=0;k<AO_TAPS;k++){
    float q=(float(k)+.53)/float(AO_TAPS);
    vec2 uv=pixel+axis*vec2(uSize.y/uSize.x,1.)*radius*(.07+.93*q*q);
    vec3 d=reconstruct((floor(uv*uSize)+.5)/uSize)-p;
    float d2=dot(d,d);
    total+=max(dot(n,d)*inversesqrt(d2+.00008)-.13,0.)*max(0.,1.-d2*2.7);
    axis=mat2(-.73737,.67549,-.67549,-.73737)*axis;
  }
  return clamp(1.-total*(2.85/float(AO_TAPS))*uAO,.26,1.);
}
// Integrate scattering from the offset hand light up to the nearest
// surface. Sample uniformly in atan((s+b)/a), whose differential cancels
// the same 1/(3.83+d*d) attenuation used by the surface shader.
float torchFog(vec3 ray,float len,float jitter){
  float forward=dot(ray,uAim);
  if(forward<.42||len<=.085)return 0.;
  vec3 start=uCamera[3].xyz-uTorch;
  float b=dot(start,ray);
  float a=sqrt(3.83+max(0.,dot(start,start)-b*b));
  float lo=atan((.085+b)/a);
  float hi=atan((min(len,23.9)+b)/a);
  float delta=(hi-lo)/float(TORCH_SAMPLES);
  // Advance tangent by the angle addition formula.
  float t=tan(lo+delta*(.3+.4*jitter)), dt=tan(delta);
  vec4 origin=uTorchMatrix*vec4(uCamera[3].xyz,1.);
  vec4 direction=uTorchMatrix*vec4(ray,0.);
  float energy=0.;
  for(int i=0;i<TORCH_SAMPLES;i++){
    float s=a*t-b;
    vec3 toPoint=start+ray*s;
    float cosine=dot(normalize(toPoint),uAim);
    if(cosine>.81){
      vec4 v=origin+direction*s;
      float visible=textureGrad(tTorch,v.xyz/max(.001,v.w),vec2(0.),vec2(0.));
      float cone=.56*smoothstep(.81,.951,cosine)+.44*smoothstep(.92,.997,cosine);
      energy+=visible*cone*exp(-s*uDensity);
    }
    t=(t+dt)/(1.-t*dt);
  }
  return (delta/a)*energy;
}
void main() {
  // The reduced buffer can have an odd size over an even depth target.
  // Centre the normal stencil on one actual depth texel. At a half-texel
  // tie, rounding each neighbour independently can flatten a whole row.
  vec2 pixel=(floor(coord*uSize)+.5)/uSize;
  vec3 v=reconstruct(pixel);
  float jitter=fract(uPhase+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float ao=uAO>.0&&v.z>-38.?occlusion(v,pixel,jitter):1.;
  if(uCascade){
    // Depth still belongs to the rocks. Attenuate their occlusion as
    // cascade coverage builds up. Moving solids and lakes start at zero.
    float stable=textureLod(tScene,coord,0.).a;
    float cover=smoothstep(.0,.25,stable)*(1.-smoothstep(.25,1.,stable));
    #ifdef WEBGPU
    // The main water surface reserves half coverage for reactive AA.
    if(abs(stable-.5)<.004)cover=0.;
    #endif
    ao=mix(ao,1.,cover);
  }
  float len=min(46.,length(v));
  vec3 row=mat3(uCamera)*normalize(v);
  vec3 a=(uLightMatrix*vec4(uCamera[3].xyz,1.)).xyz;
  vec3 ds=mat3(uLightMatrix)*row*(len/float(STEPS));
  float sum=0.;
  if(uShafts>0.){
    vec3 p=a+ds*(.07+.86*jitter);
    float decay=exp(-len*uDensity/float(STEPS)),transmittance=1.;
    for(int i=0;i<STEPS;i++){
      float sunny=textureGrad(tShadow,p,vec2(0.),vec2(0.));
      sum+=sunny*transmittance;
      p+=ds;transmittance*=decay;
    }
  }
  float lamp=uFlash>.001&&uShafts>0.?torchFog(row,len,jitter):0.;
  fragColor=vec4(sum*len/(float(STEPS)*46.)*uShafts,ao,min(1.,-v.z/54.),lamp);
}
