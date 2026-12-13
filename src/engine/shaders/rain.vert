precision highp float;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 cameraPosition,uHorizon,uSun,uEnergy,uTorch,uAim;
uniform vec4 uClimate, uBolt;
uniform float uTime,uDrift,uGust,uFlash,uDropScale;
uniform vec2 uSize;
in vec3 position;
in vec4 seed;
out vec2 vShape;
flat out vec4 vColor;

void main(){
  float rain=uClimate.y;
  // Stable world-space paths. Wrapping only occurs outside the visible
  // sphere. Two sizes of field keep both nearby drops and distant curtains.
  bool mist=gl_InstanceID%5==0;
  bool farField=!mist&&gl_InstanceID%4<2;
  float width=farField?46.:mist?22.:17.;
  float height=farField?31.:15.;
  vec3 size=vec3(width,height,width);
  float speed=7.+3.35*seed.w;
  vec3 velocity=vec3(.69*uGust,-speed,.43*uGust);
  vec3 q=seed.xyz*size;
  if(!mist)q+=vec3(.69*uDrift,-speed*uTime,.43*uDrift);
  vec3 d=mod(q-cameraPosition+size*.5,size)-size*.5;
  vec3 head=cameraPosition+d;
  float intensity=1.;
  float exposure=.014+.013*seed.w;
  float limit=width*.5;
  float dist=length(d.xz);
  float fade=1.-smoothstep(limit*.66,limit,dist);
  if(!mist)fade*=1.-smoothstep(height*.38,height*.5,abs(d.y));
  // Hide entire drops below a shelter. A falling streak starts at the
  // leading point and extends upward, so it cannot cross a floor.
  float roof=coverAt(head.xz);
  if(mist){
    float age=fract(uTime*(.91+.79*seed.w)+seed.y);
    float t=age/.147;
    vec2 side=vec2(cos(seed.z*51.),sin(seed.z*51.));
    head.y=roof+.006+(.07+.16*seed.x)*t*(1.-t);
    head.xz+=side*.076*t;
    velocity=vec3(side.x*.5,1.05-2.1*t,side.y*.5);
    fade*=1.-smoothstep(.19,1.,t);
    intensity=1.35;
    exposure=.017;
  }else{
    fade*=smoothstep(0.,.047,head.y-roof);
    if(farField)fade*=smoothstep(3.,7.,dist);
  }
  vec4 eye=viewMatrix*vec4(head,1.);
  vec4 clip=projectionMatrix*eye;
  float z=-eye.z;
  if(z<.2||fade<.001||abs(clip.x)>clip.w*1.22||abs(clip.y)>clip.w*1.22){
    gl_Position=vec4(3.,3.,3.,1.);
    vColor=vec4(0.);vShape=vec2(0.);return;
  }
  vec3 ve=mat3(viewMatrix)*velocity;
  vec2 axis=ve.xy*z+eye.xy*ve.z;
  vec2 tangent=vec2(-axis.y,axis.x)*inversesqrt(max(1.e-6,dot(axis,axis)));
  float pixels=clamp(.0046*uSize.y/max(1.,z),.88,1.91);
  // Project a shutter-length segment in perspective and broaden it only
  // across the short axis for subpixel coverage.
  vec4 tip=projectionMatrix*vec4(eye.xyz-ve*exposure*position.y,1.);
  tip.xy+=tangent*position.x*pixels*2.*tip.w/uSize;
  gl_Position=tip;
  vShape=position.xy;
  float depthFade=smoothstep(.57,1.46,z)*(.32+.68/(1.+dist*.073));
  float glimmer=.52+.48*seed.w;
  float catchLight=.59+.53*pow(max(0.,dot(normalize(head-cameraPosition),uSun)),4.);
  vec3 l=clamp(uHorizon*vec3(.53,.57,.6)+uEnergy*.008,vec3(.032,.048,.095),vec3(2.5))*catchLight;
  // Pale sky and dark street reflections on opposite sides of the drop.
  // Keep the glint dim under moonlight, even during a heavy downpour.
  l+=vec3(.11,.154,.211)*(.26+.74*smoothstep(.04,.31,uHorizon.b))*glimmer;
  if(uFlash>.001){
    vec3 beam=head-uTorch;
    l+=vec3(.66,.8,1.)*uFlash*smoothstep(.89,.99,dot(normalize(beam),uAim))*3.8/(1.+.14*dot(beam,beam));
  }
  l+=vec3(.72,.86,1.)*uBolt.w*.81;
  float alpha=rain*depthFade*glimmer*fade*intensity*uDropScale;
  vColor=vec4(l,min(.69,alpha));
}