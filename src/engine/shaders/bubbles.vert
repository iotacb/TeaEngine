precision highp float;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec2 uSize;
in vec3 position;
in vec4 aBubble;
out vec2 vUV;
out float vFade;
void main(){
  vec4 p=viewMatrix*vec4(aBubble.xyz,1.);
  float radius=aBubble.w;
  vFade=smoothstep(radius*1.1,radius*6.,-p.z);
  // Keep the glint stable as a bubble falls below pixel size.
  float pixel=-2.*p.z/(uSize.y*projectionMatrix[1][1]);
  vFade*=smoothstep(.08,.84,radius/max(pixel,.00001));
  p.xy+=position.xy*max(radius,1.23*pixel)*vec2(1.05,.98);
  vUV=position.xy;
  gl_Position=projectionMatrix*p;
}
