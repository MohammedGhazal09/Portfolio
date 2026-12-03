import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, PlaneGeometry, ShaderMaterial } from "three";
import { SKY_GLSL, useSkyUniforms, withSky } from "./sky-shader";
import { SUN, U } from "./world";

/* Is this interior point lit by the sun through the glass? Mirrors the architecture in art/build_room.py. */
const SUNLIT = /* glsl */ `
float sunlit(vec3 p){
  // walk back along the sun ray to the glass plane z = -3.5
  float t = (p.z + 3.5) / (-uSun.z);
  vec3 g = p + uSun * t;
  float a = step(0.0, t) * step(-4.45, g.x) * step(g.x, 4.45) * step(0.05, g.y) * step(g.y, 3.3);
  // the overhang edge at z = -5.4
  vec3 o = p + uSun * ((p.z + 5.4) / (-uSun.z));
  a *= step(o.y, 3.42);
  // mullions
  float m = min(min(abs(g.x+3.0), abs(g.x+1.45)), min(min(abs(g.x-0.1), abs(g.x-1.6)), abs(g.x-3.05)));
  return a * smoothstep(0.02, 0.06, m);
}`;

/** Visible sunbeams and the dust inside them. */
export const Sunbeams = () => {
  const [beam, beamMat, dust, dustMat] = useMemo(() => {
    const uniforms = { uTime: U.uTime, uNight: U.uNight, uSun: U.uSun, uCam: U.uCam, uDayTint: U.uDayTint };
    // stacked sheets between the mullions, extruded along the sun direction
    const xs = [-4.4, -3.03, -2.97, -1.48, -1.42, 0.07, 0.13, 1.57, 1.63, 3.02, 3.08, 4.4];
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const len = 8.5;
    for (let b = 0; b < xs.length; b += 2) {
      for (let k = 0; k < 7; k++) {
        const x = xs[b] + ((xs[b + 1] - xs[b]) * (k + 0.5)) / 7;
        const s = pos.length / 3;
        const p = (y: number, t: number) => pos.push(x - SUN.x * t, y - SUN.y * t, -3.46 - SUN.z * t);
        p(0.05, 0);
        p(3.25, 0);
        p(3.25, len);
        p(0.05, len);
        uv.push(0, 0, 0, 1, 1, 1, 1, 0);
        idx.push(s, s + 1, s + 2, s, s + 2, s + 3);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    const m = new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      vertexShader: `varying vec3 vP; varying vec2 vUv; void main(){ vP = position; vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 uSun, uCam, uDayTint; uniform float uTime; varying vec3 vP; varying vec2 vUv; ${SUNLIT}
      float h(vec3 p){ p=fract(p*0.3183+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float n(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.0-2.0*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        if (vP.y < 0.01 || vP.z > 3.45 || vP.x > 4.45) discard;
        float a = sunlit(vP) * (1.0-vUv.x*0.75);
        vec3 v = normalize(vP-uCam); float d = length(vP-uCam);
        float phase = 0.35 + 1.9*pow(max(dot(v,uSun),0.0), 3.0);
        a *= phase * (0.55+0.75*n(vP*1.6+vec3(0.0,-uTime*0.05,uTime*0.04))) * smoothstep(0.2,1.2,d);
        gl_FragColor = vec4(vec3(1.0,0.82,0.58)*uDayTint*a*0.0125, 1.0);
      }`,
    });
    const N = 1500;
    const dp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) dp.set([-4.3 + Math.random() * 8.6, 0.05 + Math.random() * 2.9, -3.4 + Math.random() * 5.2], i * 3);
    const dg = new BufferGeometry();
    dg.setAttribute("position", new BufferAttribute(dp, 3));
    const dm = new ShaderMaterial({
      uniforms: { ...uniforms, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `uniform float uTime, uPx; uniform vec3 uSun, uCam, uDayTint; varying float vA; ${SUNLIT}
      void main(){
        vec3 p = position; float r = fract(position.x*37.7+position.z*11.3), t = uTime*(0.10+0.14*r);
        p += 0.28*vec3(sin(t*1.3+r*40.0), sin(t+r*21.0), cos(t*1.1+r*33.0));
        vec3 v = normalize(p-uCam);
        vA = sunlit(p) * (0.25 + 2.2*pow(max(dot(v,uSun),0.0),4.0)) * (0.4+0.6*r);
        vec4 mv = viewMatrix*vec4(p,1.0);
        gl_PointSize = clamp(uPx*(1.5+2.2*r)/max(0.4,-mv.z), 1.0, 7.0);
        gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: `uniform vec3 uDayTint; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor = vec4(vec3(1.0,0.86,0.62)*uDayTint*vA*pow(max(0.0,1.0-d),1.5)*0.75,1.0); }`,
    });
    return [g, m, dg, dm];
  }, []);
  useFrame(({ size, gl }) => {
    dustMat.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 620;
    beamMat.visible = dustMat.visible = U.uNight.value < 0.6;
  });
  return (
    <>
      <mesh geometry={beam} material={beamMat} frustumCulled={false} renderOrder={6} />
      <points geometry={dust} material={dustMat} frustumCulled={false} renderOrder={7} />
    </>
  );
};

/** Dark void under the deck boards, where the terrain is cut away. */
export const Underfloor = () => (
  <mesh rotation-x={-Math.PI / 2} position={[0, -0.5, -2.1]}>
    <planeGeometry args={[13.1, 12.1]} />
    <meshBasicMaterial color="#020201" />
  </mesh>
);

/** Reflecting pool: mirrors the sky function exactly, with wind ripples and a lit basin at night. */
export const Pool = () => {
  const sky = useSkyUniforms();
  const [geo, mat] = useMemo(() => {
    const g = new PlaneGeometry(3.7, 2.2).rotateX(-Math.PI / 2).translate(4.15, -0.055, -6.7);
    const m = new ShaderMaterial({
      uniforms: { ...sky, uCam: U.uCam, uLamp: U.uLamp, uAmb: U.uAmb, uSunCol: U.uSunCol },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: withSky(`${SKY_GLSL} uniform vec3 uCam, uAmb, uSunCol; uniform float uLamp; varying vec3 vP;
      vec2 rip(vec2 p){ float t=uTime; vec2 g=vec2(0.0);
        for(int i=0;i<5;i++){ float a=float(i)*1.9+0.4; vec2 d=vec2(cos(a),sin(a)); float f=7.0+float(i)*5.3; g+=d*cos(dot(p,d)*f+t*(1.1+0.4*float(i)))/(1.0+float(i)*0.6); }
        return g; }
      float caustic(vec2 q){
        vec2 p = mod(q*3.1, 6.2831853)-250.0, i = p; float c = 1.0;
        for (int n=0;n<5;n++){ float t = uTime*0.55*(1.0-3.5/float(n+1));
          i = p + vec2(cos(t-i.x)+sin(t+i.y), sin(t-i.y)+cos(t+i.x));
          c += 1.0/length(vec2(p.x/(sin(i.x+t)/0.005), p.y/(cos(i.y+t)/0.005))); }
        return min(pow(abs(1.17-pow(c/5.0,1.4)), 8.0), 1.6);
      }
      // look through the surface into a tiled basin with a lamp at each end
      vec3 basin(vec3 rd){
        vec3 lo = vec3(2.3,-1.3,-7.8), hi = vec3(6.0,0.0,-5.6);
        vec3 k = max((lo-vP)/rd, (hi-vP)/rd);
        float t = min(k.x, min(k.y, k.z));
        vec3 h = vP + rd*t;
        vec2 q = t==k.y ? h.xz : t==k.x ? h.zy : h.xy;
        vec2 cell = q/0.15, e = abs(fract(cell)-0.5);
        float fade = exp(-length(vP-uCam)*0.12);
        float tile = 0.78+0.32*h31(vec3(floor(cell), t==k.y ? 1.0 : 2.0));
        vec3 alb = vec3(0.17,0.30,0.31)*mix(1.0, tile*mix(1.0, 0.55, smoothstep(0.455,0.48,max(e.x,e.y))), fade);
        float c = caustic(t==k.y ? h.xz : q*vec2(1.0,0.6)+3.0);
        vec3 a = h-vec3(2.36,-0.55,-6.7), b = h-vec3(5.94,-0.55,-6.7);
        float lamps = 0.34/(0.22+dot(a,a)) + 0.34/(0.22+dot(b,b)) + 0.12;
        vec3 day = uAmb*0.30 + uSunCol*(0.05+0.22*c*smoothstep(-0.1,-0.5,h.y));
        vec3 col = alb*(day*(1.0-uLamp) + uLamp*vec3(0.62,1.0,0.96)*lamps*(0.75+1.5*c));
        col += uLamp*vec3(0.9,1.0,0.92)*2.2*(smoothstep(0.13,0.09,length(a))+smoothstep(0.13,0.09,length(b)));
        vec3 tr = exp(-t*vec3(0.62,0.17,0.15));
        return col*tr + (uAmb*vec3(0.004,0.016,0.018) + uLamp*vec3(0.006,0.060,0.068)*(0.5+lamps*0.5))*(1.0-tr.r);
      }
      void main(){
        float br = 0.35+0.65*n31(vec3(vP.xz*0.5, uTime*0.15));
        vec3 n = normalize(vec3(-rip(vP.xz).x*0.011*br, 1.0, -rip(vP.xz).y*0.011*br));
        vec3 v = normalize(vP-uCam), r = reflect(v,n); r.y = abs(r.y);
        float F = 0.02+0.98*pow(1.0-max(dot(-v,n),0.0),5.0);
        vec3 sky = min(skyColor(r), vec3(6.0));
        // the far hills and meadow line, mirrored
        float hill = 1.0-smoothstep(0.035,0.06,r.y);
        sky = mix(sky, (uAmb*0.10+uSunCol*0.05)*vec3(0.55,0.9,0.35), hill*step(r.z,0.0)*0.85);
        // house side
        sky = mix(sky, vec3(0.15,0.105,0.07)*(uAmb+0.1)+vec3(0.55,0.28,0.10)*uLamp*0.5, smoothstep(0.25,0.5,r.z)*(1.0-smoothstep(0.30,0.55,r.y)));
        vec3 wave = normalize(vec3(n.x*3.0, 1.0, n.z*3.0));
        vec3 body = basin(refract(v, wave, 0.75));
        gl_FragColor = vec4(mix(body, sky, F), 1.0);
      }`),
    });
    return [g, m];
  }, [sky]);
  return <mesh geometry={geo} material={mat} />;
};

/** Fire pit: volumetric-looking flame billboards and sparks, lit when the lamps come on. */
export const Fire = () => {
  const camera = useThree((s) => s.camera);
  const [geo, mat, sg, sm] = useMemo(() => {
    const g = new PlaneGeometry(1.3, 1.7).translate(0, 0.62, 0);
    const m = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uLamp: U.uLamp },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform float uTime,uLamp; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fb(vec2 p){ return n(p)*0.5+n(p*2.1)*0.27+n(p*4.3)*0.15+n(p*8.7)*0.08; }
      void main(){
        vec2 p = vUv*2.0-1.0; float y = vUv.y;
        p.x += (fb(vec2(p.x*1.6, y*1.9-uTime*1.5))-0.5)*0.85*y;
        float q = fb(vec2(p.x*2.6, y*2.2-uTime*2.3));
        float shape = 1.0-smoothstep(0.0, 0.62*(1.0-y*0.78)+0.02, abs(p.x));
        float f = shape*smoothstep(1.0,0.1,y+ (1.0-q)*0.75-0.12)*smoothstep(0.0,0.1,y);
        f *= 0.55+q;
        vec3 c = mix(vec3(0.9,0.10,0.01), vec3(1.0,0.42,0.06), smoothstep(0.1,0.5,f)); c = mix(c, vec3(1.0,0.85,0.45), smoothstep(0.5,0.95,f));
        gl_FragColor = vec4(c*f*f*7.0*uLamp, 1.0);
      }`,
    });
    const N = 60;
    const r = new Float32Array(N * 3);
    for (let i = 0; i < N * 3; i++) r[i] = Math.random();
    const s = new BufferGeometry();
    s.setAttribute("position", new BufferAttribute(r, 3));
    const p = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uLamp: U.uLamp, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `uniform float uTime,uPx; varying float vA; void main(){ float l=fract(uTime*(0.22+0.25*position.x)+position.y); vec3 p=vec3((position.x-0.5)*0.6+sin(uTime*2.0+position.z*30.0)*0.22*l, l*2.6*(0.5+position.z), (position.z-0.5)*0.6+cos(uTime*1.7+position.x*30.0)*0.22*l); vA=(1.0-l)*step(0.1,l); vec4 mv=modelViewMatrix*vec4(p,1.0); gl_PointSize=uPx*3.0/max(0.5,-mv.z)*3.0; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform float uLamp; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(vec3(1.0,0.4,0.1)*6.0*vA*pow(max(0.0,1.0-d),2.0)*uLamp,1.0); }`,
    });
    return [g, m, s, p];
  }, []);
  const ref = useMemo(() => ({ current: null as import("three").Group | null }), []);
  useFrame(({ size, gl }) => {
    const g = ref.current;
    if (!g) return;
    g.visible = U.uLamp.value > 0.01;
    g.rotation.y = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z);
    sm.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 900;
  });
  return (
    <group ref={(g) => void (ref.current = g)} position={[-5, -0.42, -12.4]}>
      <mesh geometry={geo} material={mat} renderOrder={8} />
      <points geometry={sg} material={sm} renderOrder={9} frustumCulled={false} />
    </group>
  );
};
