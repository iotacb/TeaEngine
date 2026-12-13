precision highp float;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
uniform vec3 uOrigin,uStep;
uniform vec2 uTexelStep;
uniform float uTime,uWind;
in vec3 position;
in vec4 normal;
in vec2 uv, lightUV;
in vec4 pigment, surface;
out vec3 vP, vN;
out vec2 vUV, vLM;
flat out vec4 vPigment, vSurface;
flat out float vRelief;
void main(){
    vP=(modelMatrix*vec4(position*uStep+uOrigin,1.)).xyz;
    mat3 m=mat3(modelMatrix);
    vec3 sc=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
    vN=m*(normal.xyz/max(sc,vec3(1.e-12)));
    vRelief=round(normal.w*127.);
    vUV=uv*uTexelStep;
    vLM=lightUV;
    #if defined(CUTOUT) && !defined(DEPTH_PASS)
    if(surface.a==13.){
      // A shared gust travels through neighbouring crowns. Bend the tips
      // more than the stems. Position zero stays stable for the depth cache.
      float p=dot(vP.xz,vec2(.72,.19))+vP.y*.315;
      float breeze=sin(uTime*1.41+p)+.35*sin(uTime*3.1+p*1.78);
      float bend=(1.-clamp(vUV.y,0.,1.))*(.013+.031*smoothstep(1.,6.,vP.y));
      vP+=vec3(.69,.11,.44)*uWind*bend*breeze;
    }
    #endif
    vPigment=vec4(pigment.rgb/255.,pigment.a);
    vSurface=vec4(surface.rgb/255.,surface.a);
    gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
}
