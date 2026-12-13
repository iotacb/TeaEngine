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
highp vec3 surfaceRadiance(highp vec2 g) {
  g*=uMapScale;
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
#endif
