#ifndef REFLECT_PASS
#ifndef ROOM_COUNT
#define ROOM_COUNT 3
#endif
uniform highp samplerCube tRoom0,tRoom1,tRoom2;
uniform int uRoomCount;
uniform float uRoomMips;
uniform vec3 uRoomLo[3],uRoomHi[3],uRoomCenter[3];
// Parallax-correct a room capture by intersecting the reflected ray with
// the proxy walls. Blend through a narrow border into adjacent volumes
// or the low-frequency environment instead of fading a metal to black.
vec3 roomRadiance(vec3 origin,vec3 ray,float rough,vec3 fallback){
  vec3 sum=vec3(0.);
  float remaining=1.;
  #if ROOM_COUNT > 0
  for(int i=0;i<ROOM_COUNT;i++){
    if(i>=uRoomCount)break;
    vec3 a=uRoomLo[i],b=uRoomHi[i],inside=min(origin-a,b-origin);
    float edge=min(inside.x,min(inside.y,inside.z));
    if(edge<0.)continue;
    vec3 walls=mix(a,b,step(vec3(0.),ray));
    vec3 t=abs(walls-origin)/max(abs(ray),vec3(.0001));
    vec3 r=origin+ray*min(t.x,min(t.y,t.z))-uRoomCenter[i];
    float mip=clamp(rough*(1.55-.55*rough)*uRoomMips-.5,0.,uRoomMips);
    vec3 sampleLight=vec3(0.);
    if(i==0)sampleLight=textureLod(tRoom0,r,mip).rgb;
    #if ROOM_COUNT > 1
    else if(i==1)sampleLight=textureLod(tRoom1,r,mip).rgb;
    #endif
    #if ROOM_COUNT > 2
    else sampleLight=textureLod(tRoom2,r,mip).rgb;
    #endif
    float weight=remaining*smoothstep(0.,.39,edge);
    sum+=unpackLight(sampleLight)*weight;
    remaining-=weight;
    if(remaining<.001)break;
  }
  #endif
  return sum+remaining*fallback;
}
vec3 localReflection(vec3 origin,vec3 ray,float rough){
  return roomRadiance(origin,ray,rough,vec3(0.));
}
#endif
