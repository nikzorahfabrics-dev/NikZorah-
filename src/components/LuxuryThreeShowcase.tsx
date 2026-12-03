import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface LuxuryThreeShowcaseProps {
  fallbackImage?: string;
  className?: string;
}

function detectWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
    );
  } catch {
    return false;
  }
}

function isSoftwareRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(rendererName);
  } catch {
    return false;
  }
}

export const LuxuryThreeShowcase: React.FC<LuxuryThreeShowcaseProps> = ({
  fallbackImage = '/src/assets/images/nikzorah_hero_atelier_1795614458826.jpg',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(() => {
    if (typeof window === 'undefined') return true;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return reduced || !detectWebGLAvailable();
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || fallbackMode) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallbackMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !inView || fallbackMode) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let rafId = 0;
    let disposed = false;

    try {
      const width = container.clientWidth || 520;
      const height = container.clientHeight || 420;

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;

      const gl = renderer.getContext();
      const softwareGl = isSoftwareRenderer(gl);

      container.innerHTML = '';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
      camera.position.set(0.3, 1.35, 5.4);
      camera.lookAt(0, 0.05, 0);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;

      // Studio lighting setup
      const keyLight = new THREE.DirectionalLight(0xfff5e0, 2.4);
      keyLight.position.set(3.8, 5.2, 4.4);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0xc5a059, 1.5);
      rimLight.position.set(-4.2, 2.8, -3.2);
      scene.add(rimLight);

      const fillLight = new THREE.HemisphereLight(0xfaf8f3, 0x0b3b2e, 0.9);
      scene.add(fillLight);

      // Disposable resource registry
      const geometries: THREE.BufferGeometry[] = [];
      const materials: THREE.Material[] = [];
      const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
        geometries.push(g);
        return g;
      };
      const regMat = <T extends THREE.Material>(m: T): T => {
        materials.push(m);
        return m;
      };

      // Shared luxury materials
      const goldMat = regMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color('#C5A059'),
          metalness: 0.92,
          roughness: 0.18,
          envMapIntensity: 1.35,
        })
      );

      const brushedGoldMat = regMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color('#B8924A'),
          metalness: 0.88,
          roughness: 0.3,
          envMapIntensity: 1.1,
        })
      );

      const emeraldDialMat = regMat(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#0B3B2E'),
          metalness: 0.35,
          roughness: 0.25,
          clearcoat: 0.9,
          clearcoatRoughness: 0.1,
        })
      );

      const fabricSilkMat = regMat(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#0A3529'),
          roughness: 0.65,
          metalness: 0.04,
          sheen: 1.0,
          sheenRoughness: 0.42,
          sheenColor: new THREE.Color('#D8B878'),
          side: THREE.DoubleSide,
        })
      );

      const crystalMat = regMat(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#FFFFFF'),
          metalness: 0.0,
          roughness: 0.05,
          transparent: true,
          opacity: 0.22,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          reflectivity: 0.95,
        })
      );

      const pedestalMat = regMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color('#EAE4D8'),
          roughness: 0.55,
          metalness: 0.05,
        })
      );

      const heroGroup = new THREE.Group();
      scene.add(heroGroup);

      // 1. Travertine Atelier Pedestal
      const pedestal = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(2.05, 2.25, 0.24, 56)), pedestalMat);
      pedestal.position.y = -1.12;
      heroGroup.add(pedestal);

      const pedestalRim = new THREE.Mesh(regGeo(new THREE.TorusGeometry(2.06, 0.018, 16, 72)), goldMat);
      pedestalRim.rotation.x = Math.PI / 2;
      pedestalRim.position.y = -1.0;
      heroGroup.add(pedestalRim);

      // 2. Sculpted Flowing Pakistani Zari Silk Drape (Parametric Ribbon)
      const drapeGeo = regGeo(new THREE.PlaneGeometry(3.2, 1.85, 42, 24));
      const posAttr = drapeGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const y = posAttr.getY(i);
        const wave = Math.sin(x * 2.1 + y * 0.8) * 0.22 + Math.cos(y * 3.1) * 0.1;
        const arch = -0.14 * (x * x * 0.25);
        posAttr.setZ(i, wave + arch);
      }
      drapeGeo.computeVertexNormals();
      const drapeMesh = new THREE.Mesh(drapeGeo, fabricSilkMat);
      drapeMesh.rotation.set(-1.12, 0.28, -0.18);
      drapeMesh.position.set(-0.22, -0.58, -0.2);
      heroGroup.add(drapeMesh);

      // Gold Zari Border Threads along silk edge
      const zariThreadGeo = regGeo(new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(-1.55, -0.78, 0.55),
          new THREE.Vector3(-0.65, -0.62, 0.72),
          new THREE.Vector3(0.35, -0.75, 0.48),
          new THREE.Vector3(1.25, -0.84, 0.22),
        ]),
        40,
        0.016,
        8,
        false
      ));
      const zariBorder = new THREE.Mesh(zariThreadGeo, goldMat);
      heroGroup.add(zariBorder);

      // 3. Multi-part Luxury Dress Watch Assembly
      const watchGroup = new THREE.Group();
      watchGroup.position.set(0.28, 0.22, 0.35);
      watchGroup.rotation.set(-0.28, -0.35, 0.12);
      heroGroup.add(watchGroup);

      // Case body & backplate
      const caseBody = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.86, 0.82, 0.2, 48)), brushedGoldMat);
      caseBody.rotation.x = Math.PI / 2;
      watchGroup.add(caseBody);

      // Polished bezel
      const bezel = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.82, 0.065, 24, 64)), goldMat);
      bezel.position.z = 0.08;
      watchGroup.add(bezel);

      // Emerald dial face
      const dial = new THREE.Mesh(regGeo(new THREE.CircleGeometry(0.77, 48)), emeraldDialMat);
      dial.position.z = 0.105;
      watchGroup.add(dial);

      // Hour indices (12 champagne gold batons)
      const indexGeo = regGeo(new THREE.BoxGeometry(0.028, 0.11, 0.015));
      for (let h = 0; h < 12; h++) {
        const angle = (h / 12) * Math.PI * 2;
        const idx = new THREE.Mesh(indexGeo, goldMat);
        const r = 0.63;
        idx.position.set(Math.sin(angle) * r, Math.cos(angle) * r, 0.115);
        idx.rotation.z = -angle;
        if (h % 3 === 0) idx.scale.set(1.4, 1.2, 1.1);
        watchGroup.add(idx);
      }

      // Watch hands (real-time animated)
      const hourHandPivot = new THREE.Group();
      hourHandPivot.position.z = 0.125;
      const hourHand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.036, 0.36, 0.014)), goldMat);
      hourHand.position.y = 0.14;
      hourHandPivot.add(hourHand);
      watchGroup.add(hourHandPivot);

      const minHandPivot = new THREE.Group();
      minHandPivot.position.z = 0.132;
      const minHand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.024, 0.52, 0.012)), goldMat);
      minHand.position.y = 0.22;
      minHandPivot.add(minHand);
      watchGroup.add(minHandPivot);

      const secHandPivot = new THREE.Group();
      secHandPivot.position.z = 0.14;
      const secHand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.012, 0.56, 0.008)), goldMat);
      secHand.position.y = 0.2;
      secHandPivot.add(secHand);
      watchGroup.add(secHandPivot);

      const centerPin = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 20)), goldMat);
      centerPin.rotation.x = Math.PI / 2;
      centerPin.position.z = 0.138;
      watchGroup.add(centerPin);

      // Winding crown
      const crown = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.11, 20)), goldMat);
      crown.rotation.z = Math.PI / 2;
      crown.position.set(0.91, 0, 0);
      watchGroup.add(crown);

      // Sapphire glass dome
      const crystal = new THREE.Mesh(regGeo(new THREE.CircleGeometry(0.77, 48)), crystalMat);
      crystal.position.z = 0.15;
      watchGroup.add(crystal);

      // Articulated Metallic Bracelet Links (top & bottom)
      const linkGeo = regGeo(new THREE.BoxGeometry(0.46, 0.16, 0.08));
      const lugGeo = regGeo(new THREE.BoxGeometry(0.62, 0.18, 0.12));
      const topLug = new THREE.Mesh(lugGeo, brushedGoldMat);
      topLug.position.set(0, 0.88, -0.02);
      watchGroup.add(topLug);
      const botLug = new THREE.Mesh(lugGeo, brushedGoldMat);
      botLug.position.set(0, -0.88, -0.02);
      watchGroup.add(botLug);

      for (let s = 1; s <= 4; s++) {
        const tLink = new THREE.Mesh(linkGeo, s % 2 === 0 ? goldMat : brushedGoldMat);
        tLink.position.set(0, 0.88 + s * 0.15, -0.05 - s * 0.07);
        tLink.rotation.x = -0.35 * s * 0.4;
        watchGroup.add(tLink);

        const bLink = new THREE.Mesh(linkGeo, s % 2 === 0 ? goldMat : brushedGoldMat);
        bLink.position.set(0, -0.88 - s * 0.15, -0.05 - s * 0.07);
        bLink.rotation.x = 0.35 * s * 0.4;
        watchGroup.add(bLink);
      }

      // Pointer hover/drag interaction state
      let targetRotY = 0;
      let targetRotX = 0;
      let currentRotY = 0;
      let currentRotX = 0;
      let needsRender = true;

      const onPointerMove = (e: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        const ny = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;
        targetRotY = THREE.MathUtils.clamp(nx * 0.42, -0.45, 0.45);
        targetRotX = THREE.MathUtils.clamp(ny * 0.2, -0.25, 0.25);
        needsRender = true;
      };

      const onPointerLeave = () => {
        targetRotY = 0;
        targetRotX = 0;
        needsRender = true;
      };

      container.addEventListener('pointermove', onPointerMove, { passive: true });
      container.addEventListener('pointerleave', onPointerLeave, { passive: true });

      const updateWatchHands = () => {
        const now = new Date();
        const sec = now.getSeconds() + now.getMilliseconds() / 1000;
        const min = now.getMinutes() + sec / 60;
        const hr = (now.getHours() % 12) + min / 60;
        secHandPivot.rotation.z = -(sec / 60) * Math.PI * 2;
        minHandPivot.rotation.z = -(min / 60) * Math.PI * 2;
        hourHandPivot.rotation.z = -(hr / 12) * Math.PI * 2;
      };

      const renderFrame = (timeMs: number) => {
        if (disposed || !renderer) return;
        const t = timeMs * 0.001;
        updateWatchHands();

        currentRotY += (targetRotY - currentRotY) * 0.08;
        currentRotX += (targetRotX - currentRotX) * 0.08;

        heroGroup.rotation.y = currentRotY + Math.sin(t * 0.35) * 0.14;
        heroGroup.rotation.x = currentRotX;
        watchGroup.position.y = 0.22 + Math.sin(t * 1.15) * 0.045;

        renderer.render(scene, camera);
      };

      if (softwareGl) {
        updateWatchHands();
        renderer.render(scene, camera);
        let pending = false;
        const requestCoalesced = () => {
          if (pending || disposed) return;
          pending = true;
          rafId = window.requestAnimationFrame((ms) => {
            pending = false;
            if (!needsRender) return;
            needsRender = false;
            renderFrame(ms);
          });
        };
        const pointerWatcher = () => requestCoalesced();
        container.addEventListener('pointermove', pointerWatcher, { passive: true });
        container.addEventListener('pointerleave', pointerWatcher, { passive: true });
      } else {
        const animate = (ms: number) => {
          if (disposed) return;
          renderFrame(ms);
          rafId = window.requestAnimationFrame(animate);
        };
        rafId = window.requestAnimationFrame(animate);
      }

      const handleResize = () => {
        if (!container || !renderer) return;
        const w = container.clientWidth || 520;
        const h = container.clientHeight || 420;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        renderer.render(scene, camera);
      };
      window.addEventListener('resize', handleResize);

      return () => {
        disposed = true;
        window.cancelAnimationFrame(rafId);
        window.removeEventListener('resize', handleResize);
        container.removeEventListener('pointermove', onPointerMove);
        container.removeEventListener('pointerleave', onPointerLeave);
        geometries.forEach((g) => g.dispose());
        materials.forEach((m) => m.dispose());
        envTexture.dispose();
        pmremGenerator.dispose();
        renderer?.dispose();
      };
    } catch {
      setFallbackMode(true);
      if (renderer) renderer.dispose();
    }
  }, [inView, fallbackMode]);

  if (fallbackMode) {
    return (
      <div className={`relative overflow-hidden ${className}`}>
        <img
          src={fallbackImage}
          alt="NikZorah Group of Companies — Luxury Pakistani Fabrics and Timeless Watches"
          className="h-full w-full object-cover"
          loading="eager"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      aria-label="Interactive 3D showcase of NikZorah Group of Companies emerald silk and luxury timepiece"
      className={`relative cursor-grab active:cursor-grabbing select-none ${className}`}
    />
  );
};
