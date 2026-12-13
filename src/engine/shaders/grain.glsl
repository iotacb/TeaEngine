// Per-pixel PCG permutation at film cadence. Sampling sequences designed
// for shadow taps form visible diagonals when used as photographic grain.
precision highp int;
float filmGrain(float seconds) {
  uint frame=uint(mod(floor(seconds*24.),65536.));
  uint seed=uint(gl_FragCoord.x)+uint(gl_FragCoord.y)*65537u+frame*2654435761u;
  uint state=seed*747796405u+2891336453u;
  uint word=((state>>((state>>28u)+4u))^state)*277803737u;
  return float((word>>22u)^word)*(1./4294967296.)-.5;
}