import * as THREE from 'three';

/**
 * Camera-centred cubical sky: layered moving clouds and a hazy horizon, lit by a
 * moon behind them. The game camera never looks above the horizon, so this is
 * seen only mirrored in the wet ground, as the cold sheen in the shadows. It has
 * no moon disc, which would read as a pale spot painted on the asphalt.
 */
export function addNightSky(scene: THREE.Scene): void {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { time: { value: 0 } },
    vertexShader: `varying vec3 direction;
      void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec3 direction;uniform float time;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      float cloud(vec2 p){float f=0.,a=.5;for(int i=0;i<5;i++){f+=a*noise(p);p=p*2.03+11.;a*=.5;}return f;}
      void main(){vec3 d=normalize(direction);float up=max(d.y,0.);
        vec3 color=mix(vec3(.075,.10,.14),vec3(.012,.022,.043),smoothstep(0.,.7,up));
        vec2 p=d.xz/(abs(d.y)+.28)*2.6;
        float c=smoothstep(.36,.72,cloud(p+vec2(time*.005,0.)));
        float moon=dot(d,normalize(vec3(-.45,.7,-.55)));
        color+=vec3(.2,.25,.32)*pow(max(moon,0.),45.);
        color=mix(color,vec3(.065,.08,.11),c*.72*smoothstep(0.,.12,up));
        // Nearly grey, and dim: this sets how bright the unlit street is.
        color=vec3(dot(color,vec3(.333)))*vec3(.74,.9,1.1)*.32;
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.BoxGeometry(800, 800, 800), material);
  sky.name = 'Moonlit cloud skybox'; sky.renderOrder = -1000; sky.frustumCulled = false;
  sky.onBeforeRender = (_r, _s, camera) => {
    sky.position.copy(camera.position);
    sky.updateMatrixWorld();
    material.uniforms.time.value = performance.now() / 1000;
  };
  scene.add(sky);
}
