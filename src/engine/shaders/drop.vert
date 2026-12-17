precision highp float;
precision highp sampler2D;
uniform mat4 viewMatrix,projectionMatrix;
uniform sampler2D tGrid;
uniform vec3 uWaterOrigin;
uniform vec2 uSpacing;
uniform vec4 uWaves[WAVE_COUNT];
uniform float uSwell,uWaterTime;
in vec3 position;
in vec3 aCentre,aRadii;
in vec4 aBend;
in vec3 aJoin;
out vec3 vP,vN;
out vec2 vSlope,vFilm;
out float vBlend,vRush;
flat out vec3 vCentre,vRadii;
flat out vec4 vBend;
flat out vec2 vJoin;

vec4 cell(ivec2 p,ivec2 size){
  return texelFetch(tGrid,clamp(p,ivec2(0),size-1),0);
}
// Continue the actual local height, normal and foam under the outer
// rings. The wave texture is unfiltered on WebGL devices without float
// linear filtering, so interpolate the four neighbours explicitly.
float surface(vec2 xz){
  vec2 st=(xz-uWaterOrigin.xz)/uSpacing;
  ivec2 i=ivec2(floor(st)),size=textureSize(tGrid,0);
  vec2 f=fract(st);
  vec4 a=cell(i,size),b=cell(i+ivec2(1,0),size);
  vec4 c=cell(i+ivec2(0,1),size),d=cell(i+ivec2(1,1),size);
  vec4 field=mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
  vFilm=field.ba;
  if(any(lessThan(st,vec2(0.)))||any(greaterThan(st,vec2(size-1))))vFilm.y=0.;
  vSlope=vec2(mix(b.r-a.r,d.r-c.r,f.y),mix(c.r-a.r,d.r-b.r,f.x))/uSpacing;
  float swell=0.;
  vec2 slope=vec2(0.);
  for(int j=0;j<WAVE_COUNT;j++){
    vec4 w=uWaves[j];
    float angle=dot(w.xy,xz)+w.w;
    swell+=w.z*sin(angle);
    slope+=w.xy*(w.z*cos(angle));
  }
  float q=swell/max(.000001,uSwell);
  vSlope+=slope*(1.36-1.08*q*q);
  return uWaterOrigin.y+field.r+swell*(1.36-.36*q*q);
}

void main(){
  vCentre=aCentre;
  vRadii=aRadii;
  vBend=aBend;
  vJoin=aJoin.xy;
  vec2 uv=position.xy+.5;
  float angle=6.28318530718*uv.x;
  vec2 dir=vec2(-cos(angle),sin(angle));
  float k=aJoin.y;
  float h0=(aJoin.x-aCentre.y)/aRadii.y;
  float h=-cos(3.14159265359*uv.y);
  float radius=1.;
  float u=1.;
  bool pole=uv.y==0.||uv.y==1.;
  if(k>0.){
    // Solve smoothMin(distance to water, distance to drop, k) = 0.
    // The two distances on the fillet are k*u² and k*(1-u)². Split
    // the profile where its radius goes to zero so a pinching neck
    // can open into two closed poles without spanning the air gap.
    float endU=h0+k<1.?sqrt((1.-h0)/k):max(0.,(1.+k-h0)/(2.*k));
    float gap=sqrt(max(0.,(-1.-h0)/(2.*k)-.25));
    float row=floor(.5+uv.y*float(ROWS));
    pole=row==float(ROWS)||(gap>0.&&abs(row-float(RIM)-.5)<1.);
    float middle=min(.5,endU);
    if(row<=float(RIM)+.5){
      u=(middle-gap)*sin(1.570796327*row/float(RIM));
    }else{
      float t=(row-float(RIM+1))/float(ROWS-RIM-1);
      u=mix(middle+gap,endU,.5-.5*cos(3.14159265359*t));
    }
    h=h0+k*u*u;
    radius+=k*pow(max(0.,1.-u),2.);
  }
  float r=pole?0.:sqrt(max(0.,radius*radius-h*h));
  vec3 unit=vec3(r*dir.x,h,r*dir.y);
  float y=dropHeight(h).x;
  float s=1.+aBend.w*y;
  vec3 p=unit;
  p.xz=vec2(unit.x*s,unit.z/s)+aBend.xy*(y*y-.2);
  p.x+=aBend.z*(unit.z*unit.z-.2);
  vP=aCentre+p*aRadii;
  vec3 grad=dropNormal(unit,aBend);
  vBlend=min(1.,u);
  vN=mix(vec3(0.,1.,0.),grad/radius,vBlend)/aRadii;
  vFilm=vec2(0.,1.);
  vSlope=vec2(0.);
  if(u<1.){
    // Warp the lower rings onto the wave field. Apply the inverse
    // transpose of that same warp to the implicit surface gradient.
    float wave=surface(vP.xz)-aJoin.x;
    float foot=1.-u*u;
    vP.y+=wave*foot*foot;
    float stretch=1.-2.*wave*foot/(k*aRadii.y);
    vN.xz=vN.xz*stretch-vN.y*vSlope*foot*foot;
    vFilm=mix(vFilm,vec2(0.,1.),smoothstep(.15,.83,u));
  }
  vN=normalize(vN+vec3(0.,.000001,0.));
  // Capillary waves run along the moving contact, diminishing as
  // the mass clears the surface. Keep the welded outer rim fixed.
  float rise=(vP.y-aJoin.x)/aRadii.y;
  vRush=smoothstep(.39,3.8,abs(aJoin.z))*smoothstep(.15,.83,aRadii.y)
       *(1.-smoothstep(.03,1.52,rise))*smoothstep(.0,.71,vBlend);
  if(vRush>0.){
    vec3 q=(vP-aCentre)/aRadii;
    vec3 a=vec3(11.6,7.3,4.1),b=vec3(-7.3,5.3,16.9),c=vec3(17.2,-11.9,13.4);
    vec3 phase=vec3(dot(a,q),dot(b,q),dot(c,q))+uWaterTime*vec3(5.1,-8.7,11.3);
    vec3 amplitude=vec3(.033,.021,.014)*vRush;
    vec3 slope=cos(phase)*amplitude;
    vP+=vN*dot(sin(phase),amplitude)*aRadii.y;
    vec3 normalShift=(a*slope.x+b*slope.y+c*slope.z)*aRadii.y/aRadii;
    vN=normalize(vN-normalShift+vN*dot(normalShift,vN));
    vFilm.x=max(vFilm.x,vRush*vRush*(aJoin.z<0.?.42:.27));
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
  gl_Position.z=mix(gl_Position.w,gl_Position.z,.01);
}
