"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type ShieldState = "ACTIVE" | "PAUSED" | "FROZEN" | "SETTLED" | "TRIPPED";

interface OrbitGuardSceneProps {
  state: ShieldState;
  budgetRatio: number; // 0 to 1 remaining
}

const STATE_META: Record<
  ShieldState,
  { accent: number; secondary: number; glow: number; hex: string; label: string }
> = {
  ACTIVE: {
    accent: 0x1b4fd8,
    secondary: 0x0b875b,
    glow: 0x3b82f6,
    hex: "#1b4fd8",
    label: "Lease active within guardrails",
  },
  SETTLED: {
    accent: 0x0b875b,
    secondary: 0x1b4fd8,
    glow: 0x10b981,
    hex: "#0b875b",
    label: "Quote verified and payment settled",
  },
  PAUSED: {
    accent: 0xb4690e,
    secondary: 0xd99b26,
    glow: 0xf59e0b,
    hex: "#b4690e",
    label: "Circuit breaker paused lease",
  },
  TRIPPED: {
    accent: 0xc22536,
    secondary: 0xe14b5b,
    glow: 0xef4444,
    hex: "#c22536",
    label: "Attack blocked and shield locked",
  },
  FROZEN: {
    accent: 0xc22536,
    secondary: 0x64748b,
    glow: 0x991b1b,
    hex: "#c22536",
    label: "Emergency freeze enabled",
  },
};

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      8,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, "rgba(14, 26, 43, 0.22)");
    grad.addColorStop(0.45, "rgba(14, 26, 43, 0.08)");
    grad.addColorStop(1, "rgba(14, 26, 43, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Studio-lit 3D Orbital Guard Gyroscope built with Three.js.
 * Uses a procedural RoomEnvironment map for crisp metallic reflections,
 * frosted glass outer shell, instanced telemetry ticks, and a soft contact shadow.
 */
export function OrbitGuardScene({ state, budgetRatio }: OrbitGuardSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<ShieldState>(state);
  const budgetRef = useRef<number>(budgetRatio);
  const [fallbackMode, setFallbackMode] = useState(false);

  stateRef.current = state;
  budgetRef.current = budgetRatio;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setFallbackMode(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setFallbackMode(true);
      return;
    }

    const isCompact = window.innerWidth < 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isCompact ? 1.5 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    const width = el.clientWidth || 380;
    const height = el.clientHeight || 340;
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("aria-hidden", "true");
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Procedural studio reflections (zero external HDR downloads)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.set(0, 1.05, 6.9);
    camera.lookAt(0, -0.08, 0);

    // Three-point studio lighting
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
    keyLight.position.set(5, 7, 6);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdce8ff, 1.1);
    fillLight.position.set(-6, 2, 4);
    scene.add(fillLight);

    const rimLight = new THREE.PointLight(STATE_META[stateRef.current].glow, 8, 12);
    rimLight.position.set(0, 0, 2.5);
    scene.add(rimLight);

    const root = new THREE.Group();
    root.position.y = 0.08;
    scene.add(root);

    // 1. Inner luminous energy core
    const innerGeo = new THREE.SphereGeometry(0.46, isCompact ? 24 : 36, isCompact ? 24 : 36);
    const innerMat = new THREE.MeshStandardMaterial({
      color: STATE_META[stateRef.current].accent,
      emissive: STATE_META[stateRef.current].glow,
      emissiveIntensity: 0.9,
      roughness: 0.15,
      metalness: 0.2,
    });
    const innerCore = new THREE.Mesh(innerGeo, innerMat);
    root.add(innerCore);

    // 2. Frosted optical glass vault shell around the core
    const shellGeo = new THREE.SphereGeometry(0.84, isCompact ? 28 : 48, isCompact ? 28 : 48);
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.0,
      transmission: 0.88,
      ior: 1.48,
      thickness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    root.add(shellMesh);

    // Precision equatorial chrome band on the vault shell
    const eqGeo = new THREE.TorusGeometry(0.86, 0.018, 14, isCompact ? 64 : 96);
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.18,
      metalness: 0.92,
    });
    const eqBand = new THREE.Mesh(eqGeo, chromeMat);
    eqBand.rotation.x = Math.PI / 2;
    shellMesh.add(eqBand);

    // 3. Outer precision gimbal ring (machined titanium)
    const ringSegs = isCompact ? 72 : 120;
    const outerGroup = new THREE.Group();
    outerGroup.rotation.x = Math.PI * 0.36;
    root.add(outerGroup);

    const outerGeo = new THREE.TorusGeometry(1.92, 0.036, 18, ringSegs);
    const outerMat = new THREE.MeshStandardMaterial({
      color: STATE_META[stateRef.current].accent,
      roughness: 0.18,
      metalness: 0.82,
    });
    const outerRing = new THREE.Mesh(outerGeo, outerMat);
    outerGroup.add(outerRing);

    // Thin silver accent halo hugging the outer ring
    const outerHaloGeo = new THREE.TorusGeometry(2.04, 0.008, 10, ringSegs);
    const silverMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.22,
      metalness: 0.9,
    });
    const outerHalo = new THREE.Mesh(outerHaloGeo, silverMat);
    outerGroup.add(outerHalo);

    // Instanced telemetry tick marks along outer ring
    const tickCount = isCompact ? 24 : 36;
    const tickGeo = new THREE.BoxGeometry(0.018, 0.075, 0.018);
    const tickMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.3,
      metalness: 0.8,
    });
    const ticks = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < tickCount; i += 1) {
      const angle = (i / tickCount) * Math.PI * 2;
      const isMajor = i % 3 === 0;
      dummy.position.set(Math.cos(angle) * 1.78, Math.sin(angle) * 1.78, 0);
      dummy.rotation.set(0, 0, angle + Math.PI / 2);
      dummy.scale.set(isMajor ? 1.4 : 0.8, isMajor ? 1.35 : 0.75, 1);
      dummy.updateMatrix();
      ticks.setMatrixAt(i, dummy.matrix);
    }
    ticks.instanceMatrix.needsUpdate = true;
    outerGroup.add(ticks);

    // 4. Mid beveled gimbal ring (secondary emerald/status alloy)
    const midGroup = new THREE.Group();
    midGroup.rotation.x = -Math.PI * 0.25;
    midGroup.rotation.y = Math.PI * 0.18;
    root.add(midGroup);

    const midGeo = new THREE.TorusGeometry(1.42, 0.024, 16, ringSegs);
    const midMat = new THREE.MeshStandardMaterial({
      color: STATE_META[stateRef.current].secondary,
      roughness: 0.2,
      metalness: 0.84,
    });
    const midRing = new THREE.Mesh(midGeo, midMat);
    midGroup.add(midRing);

    // 5. Three orbiting merchant gate satellites with crisp halo collars
    const satGeo = new THREE.SphereGeometry(0.085, 20, 20);
    const collarGeo = new THREE.TorusGeometry(0.13, 0.012, 10, 32);
    const satMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: STATE_META[stateRef.current].secondary,
      emissiveIntensity: 0.55,
      roughness: 0.15,
      metalness: 0.65,
    });
    const satellites: THREE.Group[] = [];
    for (let i = 0; i < 3; i += 1) {
      const sat = new THREE.Group();
      const sphere = new THREE.Mesh(satGeo, satMat);
      const collar = new THREE.Mesh(collarGeo, chromeMat);
      sat.add(sphere);
      sat.add(collar);
      outerGroup.add(sat);
      satellites.push(sat);
    }

    // 6. Soft ambient orbital dust field
    const dotCount = isCompact ? 32 : 56;
    const dotPositions = new Float32Array(dotCount * 3);
    for (let i = 0; i < dotCount; i += 1) {
      const r = 2.25 + Math.random() * 0.9;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * 0.7;
      dotPositions[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
      dotPositions[i * 3 + 1] = Math.sin(phi) * r * 0.8;
      dotPositions[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
    }
    const dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute("position", new THREE.BufferAttribute(dotPositions, 3));
    const dotMat = new THREE.PointsMaterial({
      color: 0x64748b,
      size: 0.045,
      transparent: true,
      opacity: 0.45,
      sizeAttenuation: true,
    });
    const dust = new THREE.Points(dotGeo, dotMat);
    root.add(dust);

    // 7. Grounded contact shadow beneath the gyroscope
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(4.2, 4.2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.95;
    scene.add(shadowPlane);

    // Subtle pointer tilt
    let targetRotX = 0;
    let targetRotY = 0;
    const onPointerMove = (ev: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      targetRotY = ((ev.clientX - rect.left) / rect.width - 0.5) * 0.48;
      targetRotX = ((ev.clientY - rect.top) / rect.height - 0.5) * 0.32;
    };
    const onPointerLeave = () => {
      targetRotX = 0;
      targetRotY = 0;
    };
    el.addEventListener("pointermove", onPointerMove, { passive: true });
    el.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let isVisible = true;
    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries.some((entry) => entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    observer.observe(el);

    const onResize = () => {
      const w = el.clientWidth || 380;
      const h = el.clientHeight || 340;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    window.addEventListener("resize", onResize, { passive: true });

    let rafId = 0;
    let clock = 0;
    const cAccent = new THREE.Color();
    const cSecondary = new THREE.Color();
    const cGlow = new THREE.Color();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      if (!isVisible) return;

      const meta = STATE_META[stateRef.current];
      cAccent.setHex(meta.accent);
      cSecondary.setHex(meta.secondary);
      cGlow.setHex(meta.glow);

      outerMat.color.lerp(cAccent, 0.07);
      innerMat.color.lerp(cAccent, 0.07);
      innerMat.emissive.lerp(cGlow, 0.07);
      midMat.color.lerp(cSecondary, 0.07);
      satMat.emissive.lerp(cSecondary, 0.07);
      rimLight.color.lerp(cGlow, 0.07);

      const speed =
        stateRef.current === "FROZEN" || stateRef.current === "TRIPPED"
          ? 0.0018
          : stateRef.current === "PAUSED"
            ? 0.0035
            : stateRef.current === "SETTLED"
              ? 0.016
              : 0.0075;

      clock += speed;
      const t = performance.now() * 0.001;

      // Gentle levitation
      root.position.y = 0.08 + Math.sin(t * 1.4) * 0.06;
      shadowPlane.scale.setScalar(1 - Math.sin(t * 1.4) * 0.04);

      outerGroup.rotation.z = clock;
      midGroup.rotation.z = -clock * 1.45;
      midGroup.rotation.x = -Math.PI * 0.25 + Math.sin(clock * 0.7) * 0.2;
      shellMesh.rotation.y = clock * 0.65;
      dust.rotation.y = -clock * 0.25;

      // Inner core size subtly reflects remaining lease budget
      const budgetScale = 0.8 + Math.max(0, Math.min(1, budgetRef.current)) * 0.28;
      const pulse =
        stateRef.current === "PAUSED" || stateRef.current === "TRIPPED"
          ? Math.sin(t * 6.0) * 0.06
          : Math.sin(t * 2.1) * 0.02;
      innerCore.scale.setScalar(budgetScale + pulse);

      satellites.forEach((sat, idx) => {
        const angle = (idx * Math.PI * 2) / 3 + clock * 0.55;
        sat.position.set(Math.cos(angle) * 1.92, Math.sin(angle) * 1.92, 0);
        sat.rotation.y = t * 1.2 + idx;
      });

      root.rotation.y += (targetRotY - root.rotation.y) * 0.06;
      root.rotation.x += (targetRotX - root.rotation.x) * 0.06;

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", onResize);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerleave", onPointerLeave);
      innerGeo.dispose();
      innerMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      eqGeo.dispose();
      chromeMat.dispose();
      outerGeo.dispose();
      outerMat.dispose();
      outerHaloGeo.dispose();
      silverMat.dispose();
      tickGeo.dispose();
      tickMat.dispose();
      midGeo.dispose();
      midMat.dispose();
      satGeo.dispose();
      collarGeo.dispose();
      satMat.dispose();
      dotGeo.dispose();
      dotMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) {
        el.removeChild(renderer.domElement);
      }
    };
  }, []);

  const meta = STATE_META[state];

  return (
    <div className="relative flex h-[300px] w-full flex-col items-center justify-center sm:h-[360px]">
      {fallbackMode ? (
        <svg viewBox="0 0 280 280" className="h-64 w-64" role="img" aria-label={meta.label}>
          <circle
            cx="140"
            cy="140"
            r="102"
            fill="none"
            stroke={meta.hex}
            strokeWidth="3.5"
            strokeOpacity="0.88"
          />
          <ellipse
            cx="140"
            cy="140"
            rx="78"
            ry="42"
            fill="none"
            stroke={meta.hex}
            strokeWidth="2"
            strokeOpacity="0.45"
            transform="rotate(-24 140 140)"
          />
          <circle cx="140" cy="140" r="40" fill={meta.hex} fillOpacity="0.16" stroke={meta.hex} strokeWidth="2" />
          <circle cx="140" cy="38" r="6" fill={meta.hex} />
          <circle cx="228" cy="191" r="6" fill={meta.hex} />
          <circle cx="52" cy="191" r="6" fill={meta.hex} />
        </svg>
      ) : (
        <div ref={containerRef} className="h-full w-full" />
      )}
      <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface)]/92 px-3.5 py-1.5 text-xs font-medium text-[var(--ink-primary)] shadow-sm backdrop-blur">
        <span
          className="mr-2 inline-block h-2 w-2 rounded-full align-middle"
          style={{ backgroundColor: meta.hex }}
        />
        {meta.label}
      </div>
    </div>
  );
}
