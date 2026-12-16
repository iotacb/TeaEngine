// Ambient cubes share one 3D atlas, light charts one 2D atlas. Interpolate
// irradiance (linear), never the square-root bytes. The third term is the
// diffuse overcast basis, also used to scatter lightning into shaded rooms.
uniform highp sampler3D tProbes;
uniform highp vec3 uWeight[3],uProbeCell[3],uProbeScale;
highp vec3 probeRadiance(highp vec3 g) {
  g*=uProbeScale;
  highp vec3 v=textureLod(tProbes,g+uProbeCell[0],0.).rgb;
  highp vec3 sum=uWeight[0]*v*v;
  if(any(greaterThan(uWeight[1],vec3(0.)))){
    v=textureLod(tProbes,g+uProbeCell[1],0.).rgb;
    sum+=uWeight[1]*v*v;
  }
  if(any(greaterThan(uWeight[2],vec3(0.)))){
    v=textureLod(tProbes,g+uProbeCell[2],0.).rgb;
    sum+=uWeight[2]*v*v;
  }
  return sum*4.;
}
#ifndef PROBES_ONLY
uniform highp sampler2D tMap;
uniform highp vec2 uMapCell[3],uMapScale;
uniform bool uDirectional;
uniform highp float uDirectionGain;
highp vec3 surfaceRadiance(highp vec2 g) {
  g*=uMapScale;
  if(uDirectional)g.y*=.5;
  highp vec3 v=textureLod(tMap,g+uMapCell[0],0.).rgb;
  highp vec3 sum=uWeight[0]*v*v;
  if(any(greaterThan(uWeight[1],vec3(0.)))){
    v=textureLod(tMap,g+uMapCell[1],0.).rgb;
    sum+=uWeight[1]*v*v;
  }
  if(any(greaterThan(uWeight[2],vec3(0.)))){
    v=textureLod(tMap,g+uMapCell[2],0.).rgb;
    sum+=uWeight[2]*v*v;
  }
  return sum*4.;
}
// The second half of a directional lightmap holds a signed, world-space
// first moment. Flat normals always reproduce the scalar bake exactly.
highp vec3 directionalRadiance(highp vec2 uv, highp vec3 plane, highp vec3 detail){
  highp vec3 sum=vec3(0.);
  highp vec2 base=uv*uMapScale*vec2(1.,.5);
  for(int i=0;i<3;i++){
    if(i>0 && !any(greaterThan(uWeight[i],vec3(0.))))continue;
    highp vec2 p=base+uMapCell[i];
    highp vec3 e=textureLod(tMap,p,0.).rgb;
    highp vec3 m=(textureLod(tMap,p+vec2(0.,.5*uMapScale.y),0.).rgb*255.-128.)/126.;
    highp float facing=max(0.,dot(m,plane));
    highp vec3 tangent=m-plane*facing;
    highp float response=dot(tangent,detail)/max(.37,facing);
    highp float shape=length(tangent)*(1.-max(0.,dot(plane,detail)));
    sum+=uWeight[i]*e*e*clamp(1.+uDirectionGain*(response-shape),.17,2.4);
  }
  return sum*4.;
}
#endif
