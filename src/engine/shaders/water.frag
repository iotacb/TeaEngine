precision highp float;
precision highp sampler2D;
precision highp sampler2DShadow;
uniform sampler2D tUnder,tFloor,tWeather,tMirror,tPool;
uniform sampler2DShadow tShadow,tDynamic;
uniform mat4 uCamera,uMirror,uPool,uLightMatrix,uDynamicMatrix;
uniform vec3 cameraPosition,uSun,uEnergy,uSky,uHorizon,uWaterOrigin,uWaterColor;
uniform vec2 uNearFar,uSize;
uniform float uWaterTime,uSwell,uClarity,uWind,uShadows,uRain,uDynamic,uWaterDepth;
uniform int uMirrorIndex;
in vec3 vP;
in vec2 vSlope,vFilm;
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
vec3 reflection(vec2 bend,vec3 ray){
  vec3 sky=mix(uHorizon,uSky,smoothstep(0.,.57,ray.y));
  if(uMirrorIndex<0||uRain<=0.||cameraPosition.y<uWaterOrigin.y+.02)return sky;
  vec4 q=(uMirrorIndex==0?uMirror:uPool)*vec4(vP.x,uWaterOrigin.y,vP.z,1.);
  vec2 uv=.5+.5*q.xy/max(.01,q.w);
  // Reduce distortion at the limits of the mirror before fading to
  // sky. Otherwise both sides of a dark lake develop a bright fringe.
  vec2 room=clamp(.5-abs(uv-.5),vec2(0.),vec2(.045));
  uv+=clamp(bend,-room,room);
  float edge=smoothstep(.5,.53,max(abs(uv.x-.5),abs(uv.y-.5)));
  vec3 reflected=uMirrorIndex==0?texture(tMirror,uv).rgb:texture(tPool,uv).rgb;
  return mix(unpackLight(reflected),sky,edge);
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
#ifdef ROCK_BED
  if(insideRock(vP))discard;
#endif
  vec2 screen=gl_FragCoord.xy/uSize;
  float t=uWaterTime;
  float sun=visibility();
  vec3 foamLight=(.31*uSky+.16*uHorizon+.26*sun*uEnergy)*vec3(.78,.89,.93);
#ifdef SPRAY
  vec2 q=vSlope;
  float radius=dot(q,q);
  if(radius>=1.)discard;
  float opacity=1.-smoothstep(.0,1.,radius);
  vec3 color=foamLight+.38*uHorizon;
  if(vFilm.y<0.){
    vec3 froth=texture(tWeather,q*.12+vSeed*vec2(3.21,6.12)).rgb-.5;
    opacity*=vFilm.x*clamp(.28+froth.g*.56+froth.b*.38,.0,.55);
    color*=.56+froth.r*.35;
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
  vec2 offset=screen-bend*.014;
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
  // Turbulence from a landing jet breaks up the reflected image even
  // in still air. The simulated current carries this detail into the lake.
  wind+=(fine.gb+.51*b.rg)*.21*smoothstep(.03,.74,vFilm.x)*(1.-film);
#endif
#endif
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
  vec2 bend=vec2(dot(n.xz,uCamera[0].xz),dot(n.xz,-uCamera[2].xz));
  float z=1./gl_FragCoord.w;
  float gap=max(0.,depth(screen)-z);
  vec2 uv=screen-bend*min(.13,gap*.12);
  // Reject refracted samples that cross a foreground silhouette.
  float bentDepth=depth(uv)-z;
  if(bentDepth<0.||bentDepth>gap*1.6+.15)uv=screen;
  vec3 bed=unpackLight(texture(tUnder,uv).rgb);
  vec3 trans=exp(-vec3(2.4,1.05,.82)*gap/uClarity);
#ifdef SURF
  // The bottom may end below the surf. Fade it into the water colour
  // before the refraction tap can jump from submerged sand to the sky.
  trans*=1.-smoothstep(.68,1.33,gap/uClarity);
#endif
  vec2 caustics=texture(tWeather,p*.21+.063*b.rg+t*vec2(.019,-.023)).rg-.5;
  float caustic=pow(max(0.,1.-abs(caustics.g+a.g+.18*fine.g)*3.2),5.);
  bed*=(1.-.68*film)*(1.+sun*.67*caustic*smoothstep(0.,.36,gap));
  float crest=elevation/max(.08,uSwell);
  vec3 body=uWaterColor*(.46*uSky+.16*sun*uEnergy)*max(.3,.86+.48*crest);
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
#else
  fragColor=vec4(packLight(color),0.);
#endif
#ifdef INSPECT
  vec3 diagnostic=uChannel==2?n*.5+.5:uChannel==4?vec3(sun):sqrt(color/(.37+color));
  inspection=uChannel<0?vec4(0.):vec4(diagnostic,1.);
#endif
}
