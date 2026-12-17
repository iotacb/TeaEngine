precision highp float;
precision highp sampler2D;
precision highp sampler2DShadow;
uniform sampler2D tUnder,tFloor,tWeather,tMirror,tPool;
#if !defined(LIFT) && !defined(OCEAN) && !defined(CASCADE)
uniform sampler2D tBackdrop,tBackdropDepth;
uniform bool uBackdrop;
#endif
uniform sampler2DShadow tShadow,tDynamic;
uniform mat4 uCamera,uMirror,uPool,uLightMatrix,uDynamicMatrix;
uniform vec3 cameraPosition,uSun,uEnergy,uSky,uHorizon,uWaterOrigin,uWaterColor;
uniform vec2 uNearFar,uSize,uLens;
uniform vec2 uWaterSpan;
uniform float uWaterTime,uSwell,uClarity,uWind,uShadows,uRain,uDynamic,uWaterDepth;
uniform float uRefraction,uCaustics,uCapillary;
uniform int uMirrorIndex;
uniform vec2 uPlanes;
in vec3 vP;
in vec2 vSlope,vFilm;
#ifdef LIFT
uniform float uBubbles,uClip;
uniform bool uReflectDrops;
uniform sampler2D tScene,tSceneDepth;
in vec3 vN;
in float vBlend,vRush;
flat in vec3 vCentre,vRadii;
flat in vec4 vBend;
flat in vec2 vJoin;
vec3 lens(vec3 normal,out float weight);
bool interiorHit(vec3 dir,float z,vec2 screen,inout float path,out vec2 uv);
vec3 scenePoint(vec2 uv){
  float z=uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,textureLod(tFloor,uv,0.).r);
  return cameraPosition+mat3(uCamera)*vec3((uv*2.-1.)*uLens,-1.)*z;
}
#endif
#ifdef OCEAN
in float vSpan;
#endif
#ifdef SURF
in vec4 vSurf;
in vec4 vWash;
#endif
#ifndef CASCADE
uniform vec4 uWaves[WAVE_COUNT];
uniform vec4 uRings[8];
uniform int uRingCount;
uniform float uRippleSpeed;
vec2 ringSlope(vec2 p,float film){
  vec2 slope=vec2(0.);
  for(int i=0;i<uRingCount;i++){
    vec4 r=uRings[i];
    vec2 delta=p-r.xy;
    float age=uWaterTime-r.z;
    float radius=length(delta);
    float d=radius-(.08+age*uRippleSpeed*.93);
    float w=mix(.41,.19,film);
    if(d>w||d<-w*1.65)continue;
    float envelope=smoothstep(-1.65*w,-.24*w,d)*(1.-smoothstep(.0,w,d));
    float strength=r.w*(1.-smoothstep(.0,2.3,age))/(1.+radius*1.3);
    slope+=delta/max(.001,radius)*sin((d/w)*8.)*strength*envelope*mix(.19,.084,film);
  }
  return slope;
}
#endif
layout(location=0) out vec4 fragColor;
#ifdef INSPECT
uniform int uChannel;
layout(location=1) out vec4 inspection;
#endif

float visibility(){
  vec3 c=(uLightMatrix*vec4(vP+vec3(0.,.016,0.),1.)).xyz;
  float sun=1.;
  if(all(lessThan(abs(c-.5),vec3(.5))))sun=texture(tShadow,c);
  if(uDynamic>0.){
    c=(uDynamicMatrix*vec4(vP+uSun*uDynamic,1.)).xyz;
    if(all(lessThan(abs(c-.5),vec3(.5))))sun=min(sun,texture(tDynamic,c));
  }
  return mix(1.,sun,uShadows);
}
float depth(vec2 uv){
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,texture(tFloor,uv).r);
}
#if !defined(CASCADE)
// Separate depth taps may lie on entirely different surfaces. Light
// each at its own position before filtering the two radiances.
vec3 bedSample(vec2 uv,float z,float amount){
  vec3 color=unpackLight(textureLod(tUnder,uv,0.).rgb);
  if(amount<=0.)return color;
  vec3 p=cameraPosition+mat3(uCamera)*vec3((uv*2.-1.)*uLens,-1.)*z;
  float h=uWaterOrigin.y-p.y;
  return focusBed(color,p,h,uSun,uEnergy,uWaterTime,amount,2.*uLens.y*z/uSize.y);
}
// Colour is bilinear while depth is nearest. Check the same four
// texels to keep a bright foreground rim out of an otherwise valid tap.
float nearestDepth(vec2 uv){
  vec2 c=(floor(uv*uSize-.5)+.5)/uSize;
  vec2 d=1./uSize;
  return min(min(depth(c),depth(c+d)),min(depth(c+vec2(d.x,0.)),depth(c+vec2(0.,d.y))));
}
#ifndef OCEAN
// Integrate illumination along the refracted column. Thin obstructions
// should cast a soft shaft through a pool, not a cut-out on its surface.
float columnLight(vec3 dir,float path,float front){
  if(uShadows<=0.)return 1.;
  vec2 stepXZ=(dir.xz-dir.y*waterSlope(uSun))*min(3.,path)*.2;
  vec3 start=(uLightMatrix*vec4(vP+vec3(0.,.016,0.),1.)).xyz;
  vec3 stepUV=mat3(uLightMatrix)*vec3(stepXZ.x,.0,stepXZ.y);
  float light=0.;
  for(int i=0;i<5;i++){
    vec3 st=start+(float(i)+.5)*stepUV;
    light+=all(lessThan(abs(st-.5),vec3(.5)))?textureGrad(tShadow,st,vec2(0.),vec2(0.)):1.;
  }
  return mix(front,mix(1.,light*.2,uShadows),.88);
}
// Project the lip of a finite pool into the ray's image. Gradually use
// the remaining distance to a near edge instead of sampling dry tiles
// and snapping back to an unbent view of the floor.
float rimLimit(vec3 dir,vec3 delta){
  vec2 nearest=clamp(cameraPosition.xz,uWaterOrigin.xz,uWaterOrigin.xz+uWaterSpan);
  vec2 toEdge=nearest-cameraPosition.xz;
  vec2 side=sign(toEdge);
  float above=max(.0,cameraPosition.y-uWaterOrigin.y-min(.24,.17*uWaterDepth));
  vec2 margin=(dir.xz*above+toEdge*dir.y)*side;
  vec2 change=(delta.xz*above+toEdge*delta.y)*side;
  vec2 ratio=max(vec2(0.),-change)/max(vec2(.0001),margin);
  return 1./(1.+1.5*dot(ratio,ratio));
}
#endif
#endif
vec3 reflection(vec2 bend,vec3 ray){
  vec3 sky=mix(uHorizon,uSky,smoothstep(0.,.57,ray.y));
  float height=uMirrorIndex==0?uPlanes.x:uPlanes.y;
  vec3 radiance=sky;
  if(uMirrorIndex<0||uRain<=0.||cameraPosition.y<height+.02){
    vec3 local=localReflection(vP,ray,.08);
    if(dot(local,local)>.000001)radiance=local;
  }else{
    // Reflect the sample about the capture plane. When one end of a
    // pool rises, the other end keeps its own projected waterline.
    float y=height;
    #ifndef OCEAN
    y+=clamp(height-vP.y,-.65,.65);
    #endif
    vec4 q=(uMirrorIndex==0?uMirror:uPool)*vec4(vP.x,y,vP.z,1.);
    vec2 uv=.5+.5*q.xy/max(.01,q.w);
    // Reduce distortion at the limits of the mirror before fading to
    // sky. Otherwise both sides of a dark lake develop a bright fringe.
    vec2 room=clamp(.5-abs(uv-.5),vec2(0.),vec2(.045));
    uv+=clamp(bend,-room,room);
    float edge=smoothstep(.5,.53,max(abs(uv.x-.5),abs(uv.y-.5)));
    #ifdef WEBGPU
    // A small wave compresses a window or railing to a thin ribbon.
    // Filter along that ribbon, preserving detail across its short axis.
    // Bound the footprint at a fold to avoid bleeding out of the crop.
    vec2 resolution=vec2(uMirrorIndex==0?textureSize(tMirror,0):textureSize(tPool,0));
    vec2 dx=dFdx(uv),dy=dFdy(uv);
    float span=max(length(dx*resolution),length(dy*resolution));
    float keep=uCapillary>0.?min(.78,11./max(.01,span)):0.;
    vec3 reflected=uMirrorIndex==0?textureGrad(tMirror,uv,dx*keep,dy*keep).rgb
                                    :textureGrad(tPool,uv,dx*keep,dy*keep).rgb;
    #else
    vec3 reflected=uMirrorIndex==0?textureLod(tMirror,uv,0.).rgb:textureLod(tPool,uv,0.).rgb;
    #endif
    radiance=mix(unpackLight(reflected),sky,edge);
  }
  return radiance;
}

#if defined(CASCADE) && !defined(SPRAY)
in vec3 vNormal,vVelocity;
uniform vec2 uFlow;
// Crossfade two short advection intervals. A single ever-growing offset
// would stretch the texture indefinitely where the current changes.
vec3 carry(vec2 p,vec2 velocity,vec2 scale,float time){
  float a=fract(time);
  float b=fract(time+.5);
  vec3 one=texture(tWeather,(p-(a-.5)*velocity)*scale).rgb;
  vec3 two=texture(tWeather,(p-(b-.5)*velocity)*scale+vec2(.31,.67)).rgb;
  return mix(one,two,smoothstep(0.,1.,abs(2.*a-1.)))-vec3(.576,.518,.507);
}
#endif
#ifdef SPRAY
in float vSeed;
#endif
#if defined(SHEET) || defined(CONTACT)
uniform sampler2D tLiquid;
#endif
#ifdef CONTACT
in vec3 vDisc;
#endif
#ifdef ROCK_BED
uniform sampler2D tBed;
uniform vec3 uBed;
// Surface triangles can bridge a sharp ridge between two valid vertices.
// Match the CPU's bilinear bed even without float texture filtering.
bool insideRock(vec3 p){
  vec2 q=(p.xz-uBed.xy)*uBed.z;
  ivec2 i=ivec2(floor(q));
  if(any(lessThan(i,ivec2(0)))||any(greaterThanEqual(i,textureSize(tBed,0)-1)))return false;
  vec2 f=fract(q);
  float a=mix(texelFetch(tBed,i,0).r,texelFetch(tBed,i+ivec2(1,0),0).r,f.x);
  float b=mix(texelFetch(tBed,i+ivec2(0,1),0).r,texelFetch(tBed,i+ivec2(1),0).r,f.x);
  return p.y<mix(a,b,f.y);
}
#endif
void main(){
#ifndef CASCADE
  // The shortened near plane affects clipping only. Reconstruct the
  // same depth as the opaque pass, clamping the last few cm at the eye.
  gl_FragDepth=max(0.,(1.-uNearFar.x*gl_FragCoord.w)*uNearFar.y/(uNearFar.y-uNearFar.x));
#endif
#ifdef LIFT
  if(vFilm.y<.5||(uReflectDrops&&(vP.y<uClip-.025||vBlend<.24)))discard;
  float weight;
  // A free lens has two interfaces. Close to the waterline the far
  // ray may stay in the basin instead. Continue it through the same
  // opaque colour and depth as all the other waves.
  vec3 glass=lens(vN,weight);
  if(weight>=.9999||uReflectDrops){
    fragColor=vec4(packLight(glass),.0);
    #ifdef INSPECT
    inspection=uChannel<0?vec4(0.):vec4(uChannel==2?normalize(vN)*.5+.5:sqrt(glass/(.37+glass)),1.);
    #endif
    return;
  }
#endif
#ifdef ROCK_BED
  if(insideRock(vP))discard;
#endif
  vec2 screen=gl_FragCoord.xy/uSize;
  float t=uWaterTime;
  float sun=visibility();
  vec3 foamLight=(.31*uSky+.16*uHorizon+.26*sun*uEnergy)*vec3(.78,.89,.93);
#if defined(SHEET) || defined(CONTACT) || (!defined(CASCADE) && !defined(OCEAN))
  // Aerated water also picks up the broad, indirect room lighting.
  #ifdef SPRAY
  bool aerated=true;
  #else
  bool aerated=vFilm.x>.025;
  #endif
  if(uRoomCount>0&&aerated){
    vec3 indirect=localReflection(vP,vec3(.42,.88,.22),.96);
    foamLight=.54*foamLight+.46*indirect+.027*uEnergy;
  }
#endif
#ifdef SHEET
  vec3 eye=normalize(cameraPosition-vP);
  vec2 q=vSlope;
  vec2 st=q*vec2(.21,.32)+vSeed*vec2(.71,.91);
  vec3 mean=vec3(.576,.518,.507);
  vec3 threads=texture(tWeather,st+vec2(.04,-.21)*vFilm.x).rgb-mean;
  vec3 fine=texture(tWeather,st*3.1+threads.gb*.53).rgb-mean;
  vec3 grain=texture(tWeather,vP.xy*.84+vP.z*.64+threads.rb+vSeed).rgb-mean;
  vec3 n=normalize(cross(dFdx(vP),dFdy(vP)));
  n=normalize(n+2.55*threads+1.23*fine+.81*grain);
  if(dot(n,eye)<0.)n=-n;
  float height=q.y+.11*sin(vSeed*13.+q.x*4.);
  float edge=min(1.-abs(q.x),min(q.y,1.-q.y));
  float holes=dot(threads,vec3(1.32,.81,-.32))+.78*fine.g+grain.b*.6;
  float tear=1.02*vFilm.y+.32*height+holes+.36*q.x*q.x;
  float coverage=(1.-smoothstep(.59,.82,tear))*(1.-smoothstep(.54,.91,vFilm.y));
  coverage*=smoothstep(.0,.14,edge);
  if(coverage<.01)discard;
  vec3 ray=reflect(-eye,n);
  vec3 environment=localReflection(vP,ray,.082);
  if(dot(environment,environment)<.00001)environment=mix(uHorizon,uSky,smoothstep(.03,.78,ray.y));
  float fresnel=.065+.87*pow(1.-clamp(dot(n,eye),0.,1.),3.);
  vec2 bend=vec2(dot(n,uCamera[0].xyz),dot(n,uCamera[1].xyz));
  vec2 uv=screen-bend*(.047*uRefraction/(1.+.42/gl_FragCoord.w));
  vec3 behind=unpackLight(textureLod(tLiquid,uv,0.).rgb);
  vec3 color=mix(behind*vec3(.78,.93,.97),environment,fresnel);
  float air=smoothstep(-.35,.38,holes+grain.g+.08)*(.46+.42*vFilm.y);
  vec3 froth=.36*foamLight+.085*uSky+.115*uHorizon+.028*uEnergy*(.16+.84*sun);
  color=mix(color,froth*(.93+fine.r+grain.b),air);
  color+=uEnergy*sun*pow(max(0.,dot(ray,uSun)),82.)*.35;
  float opacity=coverage*(.57+.20*fresnel+.17*air);
#elif defined(SPRAY)
  vec2 q=vSlope;
  float radius=dot(q,q);
  if(radius>=1.)discard;
  float opacity=1.-smoothstep(.0,1.,radius);
  vec3 color=foamLight+.38*uHorizon;
#ifdef CONTACT
  if(vSeed>=1.&&vFilm.y>0.){
    // The projected bead is stretched along its velocity. Its outer
    // rim reflects the room and a small sun disc catches one shoulder.
    vec3 eye=normalize(cameraPosition-vP);
    vec3 bead=normalize(eye*sqrt(1.-radius)+vDisc);
    vec3 ray=reflect(-eye,bead);
    vec3 light=localReflection(vP,ray,.067);
    if(dot(light,light)<.00001)light=mix(uHorizon,uSky,smoothstep(-.4,.74,ray.y));
    vec2 shift=vec2(dot(vDisc,uCamera[0].xyz),dot(vDisc,uCamera[1].xyz));
    float spread=min(.065,vFilm.y*gl_FragCoord.w*3.1)*uRefraction;
    vec3 behind=unpackLight(textureLod(tLiquid,screen-shift*spread,0.).rgb);
    float glint=pow(max(0.,dot(bead,normalize(uSun+eye))),35.);
    color=mix(behind*vec3(.69,.86,.92),light,.12+.71*radius*radius);
    color+=foamLight*(.065+.18*radius)+sun*uEnergy*glint*.89;
    opacity=(1.-smoothstep(.67,1.,radius))*(.76+.18*radius);
  }else
#endif
  if(vFilm.y<0.){
    vec3 froth=texture(tWeather,q*.12+vSeed*vec2(3.21,6.12)).rgb-.5;
    opacity*=vFilm.x*clamp(.28+froth.g*.56+froth.b*.38,.0,.55);
    color*=(.56+froth.r*.35)*(vSeed>1.?.51:1.);
    if(vSeed>=1.)opacity*=1.-smoothstep(.08,.38,1.-vFilm.x);
  }else if(vFilm.y>.1){
    float age=1.-vFilm.x;
    vec2 uv=q*.13+vSeed*9.+vec2(.055,-.052)*age;
    vec3 smoke=texture(tWeather,uv).rgb-.5;
    float detail=texture(tWeather,uv*2.7+smoke.rg*.19).g-.5;
    opacity*=smoothstep(0.,.21,age)*vFilm.x*clamp(.095+smoke.g*.32+detail*.26,0.,.32);
    opacity*=smoothstep(0.,.5,depth(screen)-1./gl_FragCoord.w);
  }else opacity*=vFilm.x*.92;
  vec3 n=vec3(0.,1.,0.);
#elif defined(CASCADE)
  vec3 view=normalize(cameraPosition-vP);
  vec2 across=vec2(-uFlow.y,uFlow.x);
  // Project the current onto a continuous path over the lip and down
  // the drop. The transverse component splits the flow around obstacles.
  vec2 path=vec2(dot(vP.xz,across),vP.y-dot(vP.xz,uFlow)*.74);
  vec2 velocity=vec2(dot(vVelocity.xz,across),vVelocity.y-dot(vVelocity.xz,uFlow)*.74);
  float speed=length(vVelocity);
  float falling=smoothstep(.22,.84,-vVelocity.y/max(.1,speed));
  vec2 drift=velocity*vec2(.65,1.)*(.22+.185/(1.+.32*speed));
  vec3 folds=texture(tWeather,path*vec2(.23,.059)+vec2(.005,.066)*t).rgb-vec3(.576,.518,.507);
  float phase=t*.96+.093*path.x+.02*path.y+.06*folds.r;
  vec3 stream=carry(path+folds.rg*.049,drift/.96,vec2(.36,mix(.16,.075,falling)),phase);
  vec3 fine=carry(path+stream.rg*.021,drift*.70,vec2(.78,.21),phase*1.62+.37);
  vec3 beads=texture(tWeather,path*vec2(1.18,.39)+stream.rg*.058+vec2(.016,.86)*t).rgb-.5;
  // As the water accelerates it thins into filaments with air in between.
  vec2 ribbon=path*vec2(.73,.057)+.036*folds.rg+.019*stream.rg+vec2(.008,.142)*t;
  vec3 strands=texture(tWeather,ribbon).rgb-.5;
  vec3 surface=normalize(vNormal);
  vec3 flow=vVelocity/max(.01,speed);
  vec3 face=normalize(surface-.62*falling*flow*dot(surface,flow));
  vec3 n=normalize(face+.47*stream+.35*fine+.24*beads+.33*falling*strands);
  if(dot(n,view)<0.)n=-n;
  float fresnel=pow(1.-clamp(dot(n,view),0.,1.),3.);
  vec2 bend=vec2(dot(n,uCamera[0].xyz),dot(n,uCamera[1].xyz));
  vec2 offset=screen-bend*.014*uRefraction;
  if(depth(offset)<1./gl_FragCoord.w)offset=screen;
  vec3 bed=unpackLight(texture(tUnder,offset).rgb);
  vec3 ray=reflect(-view,n);
  vec3 sky=mix(uHorizon,uSky,smoothstep(.0,.68,ray.y));
  // Clear water bends the image of the rock behind it. Entrained air
  // locally replaces this transmission with bright scattering.
  vec3 body=bed*vec3(.62,.79,.78)+(.023+uWaterColor*.4)*uHorizon;
  vec3 color=mix(body,sky,.2+.51*fresnel);
  // Broad folds stay coherent for longer than the small air bubbles.
  float turbulence=.56*folds.g+.57*stream.g+.14*stream.r+.105*stream.b+.32*fine.g+.14*fine.b+.095*beads.b;
  turbulence+=falling*(.4*strands.g+.17*strands.b);
  float air=clamp(vFilm.x,0.,1.);
  float sheet=falling*(1.-smoothstep(.23,.72,air));
  float white=smoothstep(.14,.845,air*.66+turbulence+.105+sheet*(.075+.27*stream.g));
  float lighting=.72+.28*max(0.,dot(uSun,n));
  color=mix(color,(foamLight+.14*sky)*lighting*(.89+.65*turbulence),white);
  float glint=max(0.,dot(ray,uSun));
  color+=uEnergy*sun*(pow(glint,138.)*.7+pow(glint,32.)*.09);
  float core=smoothstep(1.,3.55,vFilm.y);
  float edge=smoothstep(.0,.42,abs(dot(surface,view)));
  float veil=mix(.18+.21*white,1.,edge);
  float opacity=core*veil*clamp(.49+.44*white+.08*fresnel+.14*fine.g,.18,.97);
#else
  if(vFilm.y<.5)discard;
#ifdef SURF
  if(vSurf.w<=0.&&vWash.x<.002)discard;
#endif
  vec3 view=normalize(cameraPosition-vP);
  vec2 p=vP.xz;
  float dist=length(cameraPosition-vP);
  float chop=smoothstep(0.,.42,uSwell);
  float film=1.-smoothstep(.03,.095,uWaterDepth);
  // Short, crossing wavelets break up the reflection below mesh resolution.
  vec3 a=texture(tWeather,p*vec2(.051,.084)+t*vec2(-.018,.007)).rgb-.5;
  vec3 b=texture(tWeather,mat2(.8,.6,-.6,.8)*p*.158+t*vec2(.014,-.023)+.06*a.xy).rgb-.5;
  vec3 fine=texture(tWeather,p*.41+b.xy*.035-t*.022).rgb-.5;
  vec2 wind=(a.rg+b.gr*.71+fine.gb*.53)*uWind*(.037+.39*chop)*(1.-.7*film);
#ifdef OCEAN
  vec2 capillary=texture(tWeather,mat2(.76,.65,-.65,.76)*p*.72+a.rg*.07+t*vec2(.045,.037)).gb-.5;
  wind+=(capillary*.27+fine.rg*.19+b.gb*.12)*uWind*(.33+.67*chop);
#endif
#ifdef SURF
  wind=(wind+ringSlope(p,film))*(1.-.69*vSurf.x);
#else
  // Wind comes in patches. Advect broad gusts slowly, with finer
  // cross-ripples inside them. Only wind-driven detail follows this mask.
  float exposure=(1.-film)*smoothstep(.018,.058,uSwell);
  vec2 heading=normalize(uWaves[0].xy);
  mat2 basis=mat2(heading.y,-heading.x,heading.x,heading.y);
  vec2 drift=p*basis;
  vec3 gust=texture(tWeather,drift*vec2(.011,.018)+a.rg*.038-t*vec2(.006,.009)).rgb-vec3(.576,.518,.507);
  float rough=smoothstep(-.19,.18,gust.r+.36*gust.g+.27*a.g);
  vec2 uvWind=drift*vec2(.28,.83)+.19*gust.rg+.062*a.gr-t*vec2(.028,.117);
  vec3 ripple=texture(tWeather,uvWind).rgb-vec3(.576,.518,.507);
  vec2 crossWind=texture(tWeather,mat2(.61,.79,-.79,.61)*uvWind*1.68+.086*b.rg+t*.063).gb-.5;
  wind+=uWind*exposure*basis*(vec2(.085,.17)*ripple.rg+.087*crossWind+.075*b.bg);
  wind*=mix(1.,.34+1.29*rough,exposure);
  wind+=ringSlope(p,film);
#ifndef OCEAN
  // Broad, smooth folds between the shorter wind ripples. Use the same
  // moving coordinates for the reflected image and the transmitted ray.
  vec2 folds=p+b.rg*.19+a.gr*.23;
  vec2 rippleSlope=vec2(
    .58*cos(dot(folds,vec2(8.7,4.2))-t*2.7)+.42*cos(dot(folds,vec2(13.,-9.))+t*3.1),
    .67*cos(dot(folds,vec2(-4.2,10.3))+t*2.54)+.33*cos(dot(folds,vec2(8.2,12.4))-t*3.44));
  wind+=rippleSlope*(1.-film)*smoothstep(.0,.018,uSwell)*.041*(1.-smoothstep(8.,23.,dist));
  // Turbulence from a landing jet breaks up the reflected image even
  // in still air. The simulated current carries this detail into the lake.
  wind+=(fine.gb+.51*b.rg)*.21*smoothstep(.03,.74,vFilm.x)*(1.-film);
#endif
#endif
  // Four crossing wave trains below the simulation grid. Frequencies
  // follow gravity-capillary dispersion. As a wave becomes smaller than
  // a pixel its slope variance broadens the solar glint instead of aliasing.
  float variance=0.;
  if(uCapillary>0.){
    vec2 q=p+.074*a.rg+.028*b.gr+.026*sin(p.yx*3.9+p*2.7+t*.83);
    vec4 kx=vec4(16.2,9.3,-22.3,38.2);
    vec4 kz=vec4(-5.1,22.7,24.5,31.9);
    vec4 phase=kx*q.x+kz*q.y-t*vec4(12.93,15.55,18.12,22.29);
    vec4 pass=1.-smoothstep(vec4(.7),vec4(3.1),fwidth(phase));
    float gain=uCapillary*(1.-film)*clamp(.91+1.6*a.g+.92*b.r,.33,1.52);
    vec4 amplitude=gain*vec4(.047,.036,.031,.023);
    vec4 slope=cos(phase)*pass*amplitude*inversesqrt(kx*kx+kz*kz);
    wind+=vec2(dot(slope,kx),dot(slope,kz));
    variance=dot(amplitude*amplitude,1.-pass*pass);
  }
  vec2 slope=vSlope*(1.+film*2.35);
  float elevation=vP.y-uWaterOrigin.y;
#ifdef OCEAN
  // The stretched ocean mesh loses the shorter swells first. Continue
  // shading the main waves until a pixel can no longer resolve them.
  vec2 dx=dFdx(p),dy=dFdy(p);
  if(vSpan>.0){
    for(int i=0;i<min(WAVE_COUNT,6);i++){
      vec4 w=uWaves[i];
      float missing=smoothstep(.72,2.4,vSpan*length(w.xy));
      float width=max(abs(dot(w.xy,dx)),abs(dot(w.xy,dy)));
      float gain=w.z*missing*(1.-smoothstep(.62,2.7,width));
      float phase=dot(w.xy,p)+w.w;
      slope+=w.xy*(gain*cos(phase));
      elevation+=gain*sin(phase);
    }
  }
#endif
  vec3 n=normalize(vec3(-slope.x+wind.x,1.,-slope.y+wind.y));
#ifdef LIFT
  vec2 shear=texture(tWeather,p*.54+vP.y*vec2(.4,.1)-vec2(.11,.072)*t).br-.5;
  float throat=smoothstep(.0,.32,vBlend)*(1.-smoothstep(.41,.96,vBlend));
  n=normalize(vN+vec3(wind.x,0.,wind.y)*(1.-vBlend)+throat*.19*vec3(shear,a.r)
              +vRush*(.59*fine+.47*b));
  elevation=clamp(elevation,-.12,.12);
#endif
  vec2 bend=vec2(dot(n.xz,uCamera[0].xz),dot(n.xz,-uCamera[2].xz));
  float z=1./gl_FragCoord.w;
  float gap=max(0.,depth(screen)-z);
  bool submerged=!gl_FrontFacing;
  vec3 face=submerged?-n:n;
  vec3 through=refract(-view,face,submerged?1.333:1./1.333);
  // Reproject a refracted ray at the estimated opaque depth. The depth
  // buffer holds axial distance, not optical path length. Limit the
  // excursion at grazing angles where the bed is hidden off screen.
  vec3 local=transpose(mat3(uCamera))*through;
  float travel=min(gap/max(.15,-local.z),submerged?4.:uWaterDepth/max(.24,-through.y));
#ifdef LIFT
  // An object crossing the liquid is not the bed. March the bent ray
  // before accepting that object's depth, otherwise it appears twice.
  float rise=submerged?0.:smoothstep(.025,.31,vBlend);
  travel=mix(travel,min(5.,(uWaterDepth+vP.y-uWaterOrigin.y)/max(.2,-through.y)),rise);
#endif
  vec2 chart=(screen*2.-1.)*uLens;
  vec2 offset=(local.xy+local.z*chart)*travel/(2.*uLens*max(.04,z-travel*local.z));
  offset*=min(1.,.125/max(.001,length(offset)));
  offset=mix(offset,-bend*min(.13,gap*.16),film)*uRefraction;
  // Soft-limit each component towards its own screen edge. Clamping
  // the lookup would stretch one row of pool tiles into a long stripe.
  vec2 limit=max(vec2(.0001),mix(screen,1.-screen,step(vec2(0.),offset))*.57);
  vec2 ratio=offset/limit;
  offset*=inversesqrt(1.+ratio*ratio);
#ifndef OCEAN
  if(!submerged)offset*=rimLimit(mat3(uCamera)*vec3(chart,-1.),mat3(uCamera)*vec3(offset*2.*uLens,0.));
#endif
  vec2 uv=screen+offset;
#ifdef LIFT
  bool found=false;
  if(rise>0.){
    vec2 hit;
    found=interiorHit(through,z,screen,travel,hit);
    if(!found){
      vec3 guess=scenePoint(uv);
      float above=guess.y-uWaterOrigin.y;
      hit=uv;
      if(above>-.055){
        // Move below an occluder in world space, including for a
        // rolled camera. A room capture fills any remaining blind spot.
        vec3 lower=transpose(mat3(uCamera))*(guess-cameraPosition-vec3(0.,above+.13,0.));
        vec2 delta=.5+.5*lower.xy/(uLens*max(.001,-lower.z))-uv;
        hit=clamp(uv+delta*min(1.,.13/max(.001,length(delta))),vec2(.003),vec2(.997));
      }
    }
    uv=mix(uv,hit,rise);
  }
#endif
  // A candidate in front of this interface is never part of the bed.
  // Feather large discontinuities rather than dragging silhouettes.
  float bentDepth=depth(uv)-z;
  float valid=smoothstep(.0,.065,bentDepth)*(1.-smoothstep(gap*1.44+.09,gap*1.8+.28,bentDepth));
#ifdef LIFT
  valid=mix(valid,smoothstep(-.02,.08,bentDepth),rise);
#endif
  float focus=submerged?0.:uCaustics*(1.-film);
  vec3 bed=bedSample(uv,z+bentDepth,focus);
  #if !defined(LIFT) && !defined(OCEAN)
  if(uBackdrop&&!submerged){
    float nearest=nearestDepth(uv)-z;
    if(nearest<.065){
      float d=textureLod(tBackdropDepth,uv,0.).r;
      float behind=uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,d)-z;
      if(behind>max(.065,nearest+.045)){
        float weight=smoothstep(.0,.065,nearest);
        bed=mix(unpackLight(textureLod(tBackdrop,uv,0.).rgb),bed,weight);
        bentDepth=mix(behind,bentDepth,weight);
        valid=1.;
      }
    }
  }
  #endif
  if(valid<.999)bed=mix(bedSample(screen,z+gap,focus),bed,valid);
  float path=max(0.,mix(gap,bentDepth,valid))/max(.43,-local.z);
  vec3 trans=exp(-vec3(2.4,1.05,.82)*path/uClarity);
#ifdef LIFT
  if(rise>0.&&!found){
    float miss=smoothstep(-.28,.02,scenePoint(uv).y-uWaterOrigin.y);
    if(miss>0.){
      vec3 probe=localReflection(vP,through,.06);
      if(dot(probe,probe)>.000001)bed=mix(bed,probe,rise*miss);
    }
  }
#endif
#ifdef SURF
  // The bottom may end below the surf. Fade it into the water colour
  // before the refraction tap can jump from submerged sand to the sky.
  trans*=1.-smoothstep(.68,1.33,gap/uClarity);
#endif
  if(submerged){
    // At the critical angle Snell's transmission cone closes. A room
    // capture supplies the submerged return ray outside the cone.
    vec3 bounced=reflect(-view,face);
    vec3 returnLight=localReflection(vP,bounced,.08);
    vec3 inner=mix(uWaterColor*(.38*uSky+.16*uEnergy),returnLight,dot(returnLight,returnLight)>.000001?.68:.0);
    float incidence=clamp(dot(view,face),0.,1.);
    float window=smoothstep(.65,.683,incidence);
    float fresnel=.021+.979*pow(1.-clamp(dot(through,n),0.,1.),5.);
    vec3 exitLight=bed;
    if(uRoomCount>0&&window>.0){
      vec3 roomLight=localReflection(vP,through,.022);
      if(dot(roomLight,roomLight)>.000001)
        exitLight=mix(exitLight,roomLight,.54*min(1.,uRefraction)*clamp(length(offset)*18.,0.,1.));
    }
    vec3 under=mix(inner,exitLight,window*(1.-fresnel));
    under=mix(under,foamLight*.49,clamp(.65*vFilm.x,.0,.78));
    #ifdef LIFT
    under=mix(under,glass,weight);
    #endif
    fragColor=vec4(packLight(under),0.);
    #ifdef INSPECT
    inspection=uChannel<0?vec4(0.):vec4(uChannel==2?face*.5+.5:sqrt(under/(.37+under)),1.);
    #endif
    return;
  }
  bed*=1.-.68*film;
  float crest=elevation/max(.08,uSwell);
  float scatter=.115*sun;
  #ifndef OCEAN
    if(film<1.)scatter=mix(.077*columnLight(through,path,sun),scatter,film);
  #endif
  vec3 body=uWaterColor*(.46*uSky+(.045+scatter)*uEnergy)*clamp(.86+.48*crest,.3,1.44);
  vec3 ray=reflect(-view,n);
  vec3 reflected=reflection(bend*(.23+.16*film)/(1.+dist*.046),ray);
  float grazing=1.-clamp(dot(n,view),0.,1.);
  float fresnel=.035+.92*pow(grazing,4.2);
  fresnel=mix(fresnel,.21+.67*pow(grazing,2.5),film);
#ifdef OCEAN
  // Distant unresolved ripples scatter the reflected horizon.
  float haze=smoothstep(24.,104.,dist);
  reflected=mix(reflected,mix(uSky,uHorizon,.46),haze*.87);
  fresnel=.025+.68*pow(grazing,4.6);
  fresnel=mix(fresnel,.23,haze);
#endif
  vec3 color=mix(mix(body,bed,trans),reflected,fresnel);
  float glint=max(dot(uSun,ray),0.);
  float highlight=620.;
#ifndef SURF
  highlight+=exposure*(330.-590.*rough)*min(1.,uWind);
#endif
  highlight/=1.+highlight*variance;
  color+=uEnergy*sun*(pow(glint,highlight)*(.00435*highlight)+pow(glint,65.)*.068);
  // Stretch bubbles into lace around gaps in the foam. Broader eddies
  // break up the edges of a wake as it spreads and loses air.
  vec2 swirl=p*.16+b.rg*.23+fine.rg*.031+t*vec2(-.014,.054);
#ifdef SURF
  vec2 direction=normalize(uWaves[0].xy);
  swirl-=direction*(.175*t+.074*vSurf.z);
#endif
  vec3 froth=texture(tWeather,swirl).rgb-.5;
  vec3 grit=texture(tWeather,swirl*4.65+froth.rg*.39-t*.083).rgb-.5;
  float cells=abs(froth.g+.4*b.g+.24*grit.b);
  float lace=1.-smoothstep(.012,.085,cells);
  float bubbles=.26+froth.r*.52+grit.g*.72+lace*.25;
  float churn=vFilm.x;
#ifdef LIFT
  // Only islands of whitewater ride up the entering face. Break them
  // up vertically as well as over the horizontal foam coordinates.
  vec3 streaks=texture(tWeather,p*.68+vP.y*vec2(.29,-.47)+.18*grit.gr).rgb-.5;
  churn*=1.+vRush*clamp(streaks.g+1.6*streaks.r-.32,-.95,.36);
#endif
  float foam=smoothstep(.29,.83,churn*.84+.18+bubbles*.47-cells*1.57)*smoothstep(.025,.25,churn);
#ifdef SURF
  // Signed water depth at the sand and distance to the actual opaque
  // surface both matter. The latter also catches rocks and small steps.
  float column=min(vSurf.w,gap*max(.13,view.y));
  float edge=column+.045*froth.g+.026*grit.b+.035*a.r;
  float front=smoothstep(.68,1.04,vSurf.y-vSurf.z*.22+grit.r*.32+b.g*.23);
  float breaker=smoothstep(.21,.76,vSurf.x)*front*(1.-.52*smoothstep(.78,1.,vSurf.x));
  float swash=1.-smoothstep(.075,.32,edge);
  float wash=smoothstep(.53,1.,vSurf.x)*(.13+.055*vSurf.z+.24*swash);
  float frothBand=max(.75*breaker,wash)+.06+bubbles*.55-cells*1.52;
  foam+=smoothstep(.22,.74,frothBand)*smoothstep(.13,.5,vSurf.x);
  foam*=smoothstep(.006,.085,edge);
#elif defined(OCEAN)
  // Ripples and swell can both crest under a boat. Keep pockets of blue
  // between the breaking wavelets even where they meet.
  float cap=.65*smoothstep(.765,1.05,crest+bubbles*.23-cells*.48)*chop;
  foam=max(foam,cap)*(1.-.38*smoothstep(.06,.27,abs(grit.g+.55*fine.r)));
#else
  foam+=.65*smoothstep(.765,1.05,crest+bubbles*.23-cells*.48)*chop;
  foam*=1.-.27*smoothstep(.08,.38,abs(grit.b+.46*fine.r));
#endif
  foam*=1.-film*.88;
  color=mix(color,foamLight*(.63+.59*bubbles),clamp(foam,0.,.92));
  color*=mix(1.,.71,film*(1.-smoothstep(.5,.91,vFilm.y)));
#ifdef LIFT
  color=mix(color,glass,weight);
#endif
#ifdef OVERFLOW
  // Resolve the shallow leading edge against the wet stone. A small
  // variation in thickness breaks up its foam into discontinuous lace.
  float thickness=gap*max(.1,view.y);
  float wash=smoothstep(.002,.105,thickness+.024*grit.b+.032*froth.g);
  color=mix(unpackLight(texture(tUnder,screen).rgb),color,wash);
#endif
#ifdef SURF
  // At zero thickness, resolve to the undistorted sand. The receding
  // film retains a grazing reflection but cannot paint a white cutout.
  if(column<.15){
    vec3 dry=unpackLight(texture(tUnder,screen).rgb);
    float wet=vWash.x*smoothstep(.0,.028,gap*max(.13,view.y));
    float sheen=(.013+.18*pow(1.-clamp(view.y,0.,1.),4.))*(.91+.26*b.g);
    vec3 sand=mix(dry,mix(dry*.57,mix(uHorizon,reflected,.17),sheen),wet);
    // Stranded foam is pinned to the bed. The edges of each patch
    // collapse into smaller bubbles as the film drains.
    vec2 printUV=mat2(.91,.42,-.42,.91)*p*vec2(.115,.22)+.067*vWash.zw;
    vec3 patchNoise=texture(tWeather,printUV).rgb-vec3(.576,.518,.507);
    vec3 grains=texture(tWeather,p*.68+.13*patchNoise.rg+.09*vWash.wz).rgb-vec3(.576,.518,.507);
    float net=abs(patchNoise.g+.4*grains.g+.23*patchNoise.b);
    float threads=1.-smoothstep(.012,.077,net);
    float remnant=.83*patchNoise.r+.31*grains.r+.23*grains.b+.19*threads;
    float flecks=smoothstep(.14,.36,remnant-.16*(1.-vWash.y));
    float residue=wet*vWash.y*flecks*(.57+.32*threads+.29*grains.g);
    sand=mix(sand,foamLight*(.83+.24*grains.g),clamp(residue,0.,.9));
    float cover=smoothstep(.0,.13,column+.026*grit.g+.036*froth.r);
    color=mix(sand,color,cover);
  }
#endif
#endif
#ifdef CASCADE
  fragColor=vec4(packLight(color),opacity);
#elif defined(WEBGPU)
  // Distinct coverage for a short, luminance-reactive surface history.
  fragColor=vec4(packLight(color),.5);
#else
  fragColor=vec4(packLight(color),0.);
#endif
#ifdef INSPECT
  vec3 diagnostic=uChannel==2?n*.5+.5:uChannel==4?vec3(sun):sqrt(color/(.37+color));
  #if defined(WEBGPU) && !defined(CASCADE)
  // An upward-facing water sample can illuminate a nearby rim. Keep
  // both mask channels zero so it never traces a second specular ray.
  vec3 unit=n/max(.00001,dot(abs(n),vec3(1.)));
  vec2 octN=unit.z<0.?(1.-abs(unit.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),unit.xy)):unit.xy;
  inspection=uChannel<0?vec4(octN*.5+.5,0.,0.):vec4(diagnostic,1.);
  #else
  inspection=uChannel<0?vec4(0.):vec4(diagnostic,1.);
  #endif
#endif
}
