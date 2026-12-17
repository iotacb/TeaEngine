#ifndef REFLECT_PASS
uniform highp samplerCube tRoom0,tRoom1,tRoom2;
uniform int uRoomCount;
uniform float uRoomMips;
uniform vec3 uRoomLo[3],uRoomHi[3],uRoomCenter[3];
// Parallax-correct a room capture by intersecting the reflected ray with
// the proxy walls. At a boundary fade towards diffuse-only lighting.
vec3 localReflection(vec3 origin,vec3 ray,float rough){
  for(int i=0;i<3;i++){
    if(i>=uRoomCount)break;
    vec3 a=uRoomLo[i],b=uRoomHi[i],inside=min(origin-a,b-origin);
    float edge=min(inside.x,min(inside.y,inside.z));
    if(edge<0.)continue;
    vec3 walls=mix(a,b,step(vec3(0.),ray));
    vec3 t=abs(walls-origin)/max(abs(ray),vec3(.0001));
    vec3 r=origin+ray*min(t.x,min(t.y,t.z))-uRoomCenter[i];
    float mip=clamp(rough*(1.55-.55*rough)*uRoomMips-.5,0.,uRoomMips);
    vec3 sampleLight;
    if(i==0)sampleLight=textureLod(tRoom0,r,mip).rgb;
    else if(i==1)sampleLight=textureLod(tRoom1,r,mip).rgb;
    else sampleLight=textureLod(tRoom2,r,mip).rgb;
    return unpackLight(sampleLight)*smoothstep(0.,.39,edge);
  }
  return vec3(0.);
}
#endif
