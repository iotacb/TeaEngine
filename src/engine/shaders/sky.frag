precision highp float;
uniform mat4 uCamera;
uniform vec3 uSun, uSky, uEnergy, uHorizon;
uniform highp sampler2D tWeather;
uniform vec2 uLens;
uniform float uDrift,uNight;
uniform vec4 uClimate,uBolt;
in vec2 coord;
layout(location=0) out vec4 fragColor;
#ifdef INSPECT
layout(location=1) out vec4 inspection;
#endif
float hash(vec3 p){
  p=fract(p*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float stars(vec3 v) {
  vec3 q=v*146.;
  float mag=hash(floor(q));
  vec3 d=fract(q)-.5;
  float bloom=exp(-dot(d,d)*75.);
  return smoothstep(.967,1.,mag)*bloom;
}
float wiggle(float x){
  float j=floor(x);
  return mix(hash(vec3(j,uBolt.z,3.)),hash(vec3(j+1.,uBolt.z,3.)),fract(x))-.5;
}
float channel(float y){
  return .107*wiggle(y*10.)+.047*wiggle(y*33.)+.025*wiggle(y*77.)+.011*wiggle(y*218.);
}
float lightning(vec3 ray) {
  float facing=dot(ray.xz,uBolt.xy);
  if(facing<=.42||ray.y<.0)return 0.;
  float x=dot(ray.xz,vec2(-uBolt.y,uBolt.x))/facing;
  float y=ray.y/facing;
  if(abs(x)>.54||y>1.17)return 0.;
  float tower=channel(y)+.107*y;
  float dist=abs(x-tower);
  float branch=abs(x-(channel(.53)+.057+(.53-y)*.4+(.53-y)*channel(y*2.7)*3.));
  float charge=exp(-dist*513.)*6.+exp(-dist*78.)*.74;
  if(y<.53)charge+=exp(-branch*729.)*smoothstep(.15,.55,y)*1.8;
  return (charge*(1.-smoothstep(.49,.83,y))+.77*exp(-7.*x*x-15.*(y-.62)*(y-.62)));
}
void main(){
  #ifdef INSPECT
  inspection=vec4(0.);
  #endif
  vec3 ray=mat3(uCamera)*normalize(vec3((coord*2.-1.)*uLens,-1.));
  float s=clamp(dot(ray,uSun),0.,1.);
  float altitude=smoothstep(-.01,.57,ray.y);
  vec3 sky=mix(uHorizon,uSky,altitude);
  float cloudCover=uClimate.x;
  float night=smoothstep(.22,1.,uNight);
  float shade=1.;
  if(ray.y>.033){
    vec2 p=ray.xz/(ray.y+.052)*vec2(.055,.108)+.219;
    vec2 drift=uDrift*vec2(.00074,.00039);
    vec3 n=textureLod(tWeather,p-drift,1.).rgb;
    float vapour=n.r*.62+textureLod(tWeather,p*2.7+.17-drift*2.38,1.).g*.23+n.g*.21;
    float cloud=smoothstep(.494,.746,vapour)*smoothstep(.033,.21,ray.y);
    if(night>0.)sky+=night*.97*stars(ray)*smoothstep(.11,.38,ray.y);
    sky=mix(sky,uHorizon*vec3(1.31,1.32,1.277)*(.76+.4*n.b),cloud*.78);
    if(cloudCover>0.){
      // A low, wind-sheared layer and its higher, slower anvil. Self-
      // shadowing is estimated against a sample displaced toward the light.
      vec2 q=mat2(.826,.565,-.565,.826)*p*1.52-drift*2.06;
      vec3 lower=textureLod(tWeather,q,1.8).rgb;
      float detail=textureLod(tWeather,q*3.06+n.xy*.16,1.42).g;
      float optical=.55*vapour+.33*lower.r+.24*lower.g+.13*detail-.109;
      float front=smoothstep(.03,.24,ray.y);
      float body=smoothstep(.67,.89,optical+.54*cloudCover);
      float loss=smoothstep(.28,.99,optical+.19*uClimate.z);
      float flank=textureLod(tWeather,q+uSun.xz*.052,2.1).r-lower.r;
      float light=.95-.644*loss+.67*flank+.5*pow(s,7.)*(1.-loss);
      vec3 ceiling=mix(uHorizon,uSky,.52+.37*altitude)*max(.134,light);
      sky=mix(sky,ceiling,front*mix(cloud*.36,body,cloudCover)*cloudCover);
      shade=(1.-body*cloudCover*.96)*(1.-.86*cloudCover);
    }
    if(uBolt.w>.003)sky+=vec3(.72,.86,1.33)*lightning(ray)*uBolt.w;
  }
  float solar=pow(s,14.)*.48+pow(s,340.)+6.*smoothstep(.99989,.99998,s);
  sky+=shade*uEnergy*vec3(.267,.2334,.2386)*solar*(1.-night);
  if(night>0.&&s>.94){
    float disk=smoothstep(.99989,.999929,s);
    float rock=textureLod(tWeather,(ray.xy-uSun.xy)*8.+.138,2.6).r;
    sky+=night*shade*vec3(.83,.94,1.07)*(disk*(.72+rock*2.8)+.22*pow(s,384.));
  }
  fragColor=vec4(packLight(sky),1.);
}