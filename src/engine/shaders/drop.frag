// Optical continuation of the lifted part of water.frag.
vec3 unitPoint(vec3 p){
  vec3 q=(p-vCentre)/vRadii;
  float y=dropHeight(q.y).x;
  float s=1.+vBend.w*y;
  q.xz-=vBend.xy*(y*y-.2);
  q.z*=s;
  q.x=(q.x-vBend.z*(q.z*q.z-.2))/s;
  return q;
}
vec3 gradient(vec3 q){
  return dropNormal(q,vBend)/vRadii;
}
vec3 environment(vec3 start,vec3 ray){
  vec3 value=localReflection(start,ray,.041);
  if(dot(value,value)>.00001)return value;
  return mix(uWaterColor*.7,mix(uHorizon,uSky,smoothstep(.04,.78,ray.y)),smoothstep(-.44,.0,ray.y));
}
float axialDepth(vec2 uv){
  float d=textureLod(tFloor,uv,0.).r;
  return uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,d);
}
vec2 project(vec3 eye){
  return .5+.5*eye.xy/(uLens*max(.001,-eye.z));
}
// Look for submerged scene geometry *before* the second interface. This
// keeps a thin object that enters a suspended volume continuous at its edge.
bool interiorHit(vec3 dir,float z,vec2 screen,inout float path,out vec2 uv){
  vec3 start=transpose(mat3(uCamera))*(vP-cameraPosition);
  vec3 stepRay=transpose(mat3(uCamera))*dir*path;
  float previous=0.;
  for(int i=1;i<=12;i++){
    float t=float(i)/12.;
    vec3 point=start+t*stepRay;
    uv=mix(screen,project(point),min(1.,uRefraction));
    if(any(greaterThan(abs(uv-.5),vec2(.5))))break;
    float d=axialDepth(uv);
    if(d>=z-.021 && d<=-point.z+.004 && d>=-point.z-path*.13-.056){
      for(int j=0;j<3;j++){
        float mid=.5*(previous+t);
        vec3 check=start+mid*stepRay;
        vec2 st=mix(screen,project(check),min(1.,uRefraction));
        if(axialDepth(st)<-check.z){t=mid;uv=st;}
        else previous=mid;
      }
      path*=t;
      return true;
    }
    previous=t;
  }
  return false;
}
vec3 sampleScene(vec3 p,vec3 ray,vec2 screen,float z){
  // The second snapshot includes the water and opaque moving objects.
  // Box-projected probes cover the parts of a lens outside the frustum.
  vec3 lookup=transpose(mat3(uCamera))*(p-cameraPosition+ray*max(2.,z*.95));
  vec2 uv=project(lookup);
  uv=mix(screen,uv,min(uRefraction,2.));
  float distance=uNearFar.x*uNearFar.y/mix(uNearFar.y,uNearFar.x,textureLod(tSceneDepth,uv,0.).r);
  float mask=(1.-smoothstep(.34,.492,max(abs(uv.x-.5),abs(uv.y-.5))))*smoothstep(z-.12,z+.08,distance);
  vec3 behind=unpackLight(textureLod(tScene,uv,0.).rgb);
  vec3 probe=environment(p,ray);
  return mix(probe,behind,mask);
}
// A sparse field of air pockets travels with the volume. Trace only the
// segment between the two interfaces (or the first object in the water).
// Step to the next cell boundary so a change of view cannot move a bead.
vec3 entrained(vec3 color,vec3 start,vec3 end){
  float density=4.36*pow(uBubbles,.33333);
  vec3 p=(start-vCentre)/vRadii*density-vec3(.09,.49,.063)*uWaterTime;
  vec3 d=(end-start)/vRadii*density;
  float dd=dot(d,d);
  if(dd<.00001)return color;
  vec3 cell=floor(p),dir=mix(vec3(-1.),vec3(1.),step(vec3(0.),d));
  vec3 stride=1./max(abs(d),vec3(.00001));
  vec3 next=(.5+dir*(cell+.5-p))*stride;
  float f=0.;
  vec3 bead=vec3(0.);
  for(int i=0;i<30;i++){
    vec3 hash=fract(cell*vec3(.1031,.103,.0973));
    hash+=dot(hash,hash.yxz+33.33);
    vec3 seeds=fract((hash.xxy+hash.yxx)*hash.zyx);
    vec3 centre=cell+.19+.62*seeds;
    float t=dot(centre-p,d)/dd;
    vec3 delta=p+d*t-centre;
    float radius=.006+.03*pow(seeds.y,4.);
    if(t>.0&&t<1.&&dot(delta,delta)<.017){
      vec3 pos=mix(start,end,t);
      float dist=distance(pos,cameraPosition);
      float pixel=max(.002,2.*uLens.y*dist*density/(uSize.y*vRadii.y));
      float r=length(delta);
      float fade=1.-smoothstep(radius-pixel*.49,radius+pixel*.75,r);
      float coverage=fade*min(1.,1.28*radius/pixel)*smoothstep(.08,.47,dist);
      if(coverage>f){
        f=coverage;
        vec3 n=delta/max(radius,pixel*.57);
        float radial=dot(n,n);
        vec3 incident=normalize(d);
        n=normalize(n-incident*sqrt(max(.0,1.-radial)));
        vec3 ray=reflect(incident,n);
        float glint=pow(max(.0,dot(ray,uSun)),38.);
        float ring=smoothstep(.17,.79,radial);
        float light=.043+ring*(.081+.49*smoothstep(-.58,.59,ray.y));
        light+=.41*min(1.,pixel/radius)+.26*smoothstep(.45,.99,ray.y);
        bead=(.19+.57*uHorizon+.22*uSky)*light+.31*glint*uEnergy;
      }
    }
    float boundary=min(next.x,min(next.y,next.z));
    if(boundary>=1.)break;
    vec3 axes=step(next,vec3(boundary));
    cell+=dir*axes;
    next+=stride*axes;
  }
  return mix(color,color*.51+bead,f);
}
float shell(vec3 point){
  if(vJoin.y<=0.)return 1.;
  float a=clamp((point.y-vJoin.x)/(vRadii.y*vJoin.y),0.,1.);
  float u=1.-sqrt(a);
  return 1.+vJoin.y*u*u;
}
vec3 lens(vec3 normal,out float weight){
  float apart=vJoin.y>0.?smoothstep(.5,.94,((vCentre.y-vJoin.x)/vRadii.y-1.)/vJoin.y):1.;
  weight=mix(smoothstep(.32,1.,vBlend),step(.5,vBlend),apart);
  if(weight==0.)return vec3(0.);
  vec3 incident=normalize(vP-cameraPosition);
  vec3 q=unitPoint(vP);
  vec3 noise=texture(tWeather,q.xy*.27+q.z*.19+uWaterTime*.008).rgb-.5;
  float big=smoothstep(.05,.64,vRadii.y);
  vec3 n=normalize(normalize(normal)+(.014+.066*big)*noise);
  float air=0.;
  if(vRush>.001){
    vec2 st=q.xz*.54+q.y*vec2(.31,-.42)+uWaterTime*vec2(.03,-.05);
    vec3 torn=texture(tWeather,st+noise.rg*.15).rgb-vec3(.576,.518,.507);
    vec3 fine=texture(tWeather,st*3.2+torn.bg*.23).rgb-.5;
    n=normalize(n+vRush*(.96*torn+.57*fine));
    air=vRush*vRush*smoothstep(.027,.32,torn.g+.42*torn.r+.57*fine.b);
  }
  vec2 screen=gl_FragCoord.xy/uSize;
  float z=1./gl_FragCoord.w;
  vec3 front=gl_FrontFacing?n:-n;
  float cosine=clamp(dot(-incident,front),0.,1.);
  vec3 internal=refract(incident,front,gl_FrontFacing?1./1.333:1.333);
  vec3 reflected=reflect(incident,front);
  vec3 highlight=environment(vP,reflected);
  float fresnel=.021+.979*pow(1.-cosine,4.2);
  vec3 color=highlight;
  vec3 end=vP;
  if(dot(internal,internal)>.01){
    float path=0.;
    vec3 outRay=internal;
    vec3 exitP=vP;
    if(gl_FrontFacing){
      // Bracket the far interface in local space before interpolating
      // its root. The tapered lens can have a near-tangent exit.
      vec3 d=internal/vRadii;
      float lo=0.,hi=4.2/length(d);
      if(vJoin.y>0.){
        // Estimate how far above the basin this ray can leave the lens.
        // A chord varies smoothly even where a tangent to the neck
        // switches between one and three possible exit intersections.
        float chord=max(.0,-2.*dot(gradient(q),internal)/dot(d,d));
        float height=(vP.y-vJoin.x+internal.y*chord)/(vJoin.y*vRadii.y);
        weight*=mix(smoothstep(.04,1.22,height),1.,apart);
        if(weight<.0001&&!uReflectDrops)return vec3(0.);
      }
      path=clamp(-2.*dot(gradient(q),internal)/dot(d,d),.03*hi,.9*hi);
      for(int i=0;i<7;i++){
        vec3 candidate=vP+internal*path;
        vec3 point=unitPoint(candidate);
        float radius=shell(candidate);
        if(dot(point,point)>radius*radius)hi=path;
        else lo=path;
        path=(lo+hi)*.5;
      }
      vec3 point=unitPoint(vP+internal*path);
      float radius=shell(vP+internal*path);
      path=clamp(path-(dot(point,point)-radius*radius)/max(.0001,2.*dot(gradient(point),internal)),lo,hi);
      exitP=vP+path*internal;
      vec3 g=gradient(unitPoint(exitP))/radius;
      if(vJoin.y>0.){
        float u=sqrt(clamp((exitP.y-vJoin.x)/(vRadii.y*vJoin.y),0.,1.));
        g=mix(vec3(0.,1./vRadii.y,0.),g,u);
      }
      vec3 back=normalize(g-.026*noise);
      outRay=refract(internal,-back,1.333);
      if(dot(outRay,outRay)<.01){
        outRay=reflect(internal,back);
        fresnel=max(fresnel,.32);
      }
    }else{
      fresnel=max(fresnel,1.-smoothstep(.66,.72,cosine));
    }
    vec2 hit;
    vec3 behind;
    if(uReflectDrops)behind=environment(exitP,outRay);
    else if(big>.04&&gl_FrontFacing&&interiorHit(internal,z,screen,path,hit)){
      behind=unpackLight(textureLod(tUnder,hit,0.).rgb);
      exitP=vP+internal*path;
    }else{
      float exitDepth=dot(cameraPosition-exitP,uCamera[2].xyz);
      behind=sampleScene(exitP,outRay,screen,mix(z,exitDepth,min(1.,uRefraction)));
    }
    vec3 transmission=exp(-path*vec3(1.68,.56,.37)/uClarity);
    behind=mix(uWaterColor*(1.16*uSky+.21*uEnergy),behind,transmission);
    color=mix(behind,highlight,fresnel);
    end=exitP;
  }
  if(big>.04&&!uReflectDrops&&uBubbles>.0)
    color=entrained(color,gl_FrontFacing?vP:cameraPosition,end);
  float glint=max(.0,dot(reflected,uSun));
  color+=uEnergy*(1.71*pow(glint,668.)+.093*pow(glint,74.));
  color+=vec3(.13,.21,.23)*pow(1.-cosine,2.7);
  if(air>0.){
    vec3 foam=.19*uSky+.16*uHorizon+.12*uEnergy*visibility();
    color=mix(color,foam,.72*air);
  }
  return color;
}
