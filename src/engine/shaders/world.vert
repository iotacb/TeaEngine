precision highp float;
uniform mat4 viewMatrix,projectionMatrix;
#ifdef WEBGPU
struct Pose { mat4 model; mat4 last; };
layout(std430,set=0,binding=2) readonly buffer Transforms { Pose poses[]; };
#else
uniform mat4 modelMatrix;
#endif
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
#ifdef MOTION
uniform mat4 uLastVP;
out vec4 vPreviousClip;
#endif
#ifndef DEPTH_PASS
in vec2 finishAttr;
#ifdef FINISH_VECTORS
uniform vec4 uFinishRows[FINISH_VECTORS];
vec4 finishAt(int row,int column){return uFinishRows[row*5+column];}
#else
uniform highp sampler2D tFinishes;
vec4 finishAt(int row,int column){return texelFetch(tFinishes,ivec2(column,row),0);}
#endif
flat out vec4 vMaps,vMicro,vCoat,vFilm,vPane;
#endif
void main(){
    #ifdef WEBGPU
    mat4 modelMatrix=poses[gl_InstanceID].model;
    #endif
    vec4 localPosition=vec4(position*uStep+uOrigin,1.);
    vP=(modelMatrix*localPosition).xyz;
    #ifdef MOTION
    vPreviousClip=vec4(0.);
    if(lightUV.x==0.&&lightUV.y>.5)
        vPreviousClip=uLastVP*(poses[gl_InstanceID].last*localPosition);
    #endif
    mat3 m=mat3(modelMatrix);
    vec3 sc=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
    vN=m*(normal.xyz/max(sc,vec3(1.e-12)));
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
    #ifndef DEPTH_PASS
    // Sample once per vertex. Flat interpolation keeps each face's
    // settings constant and leaves all fragment samplers for images.
    int row=int(finishAttr.x);
    vMaps=vec4(round(normal.w*127.),finishAttr.y-1.,1.,finishAttr.x);
    vMicro=vec4(1.,0.,1.,1.);
    vCoat=vec4(0.,.13,0.,1.5);
    vFilm=vec4(0.,0.,.22,.09);
    vPane=vec4(0.,0.,1.,0.);
    #ifndef NO_FINISHES
    if(row>0){
        vMicro=finishAt(row,0);
        vCoat=finishAt(row,1);
        vFilm=finishAt(row,2);
        vPane=finishAt(row,3);
        vec4 extra=finishAt(row,4);
        vMaps.z=extra.x;
        if(extra.y>=0.)vSurface.g=extra.y;
        // A 24-bit RGB code fits exactly in the existing float row.
        ivec3 tint=(ivec3(int(extra.z))>>ivec3(16,8,0))&ivec3(255);
        vPigment.rgb*=vec3(tint)/255.;
    }
    #endif
    #endif
    gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
}
