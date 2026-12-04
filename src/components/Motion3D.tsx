import React, { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';

interface TiltCard3DProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  lift?: number;
  glowColor?: string;
}

/**
 * Interactive 3D perspective card with spring-damped cursor tracking and specular sheen.
 * Falls back cleanly when prefers-reduced-motion is enabled.
 */
export const TiltCard3D: React.FC<TiltCard3DProps> = ({
  children,
  className = '',
  maxTilt = 7,
  lift = 4,
  glowColor = 'rgba(30, 58, 138, 0.14)',
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const rawGlareX = useMotionValue(50);
  const rawGlareY = useMotionValue(50);
  const rawGlareOpacity = useMotionValue(0);

  const springConfig = { stiffness: 260, damping: 22, mass: 0.6 };
  const rotateX = useSpring(rawRotateX, springConfig);
  const rotateY = useSpring(rawRotateY, springConfig);
  const glareX = useSpring(rawGlareX, { stiffness: 220, damping: 24 });
  const glareY = useSpring(rawGlareY, { stiffness: 220, damping: 24 });
  const glareOpacity = useSpring(rawGlareOpacity, { stiffness: 220, damping: 24 });

  const glareBackground = useMotionTemplate`radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,0.55) 0%, ${glowColor} 38%, transparent 72%)`;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    rawRotateX.set((0.5 - py) * maxTilt * 2);
    rawRotateY.set((px - 0.5) * maxTilt * 2);
    rawGlareX.set(px * 100);
    rawGlareY.set(py * 100);
    rawGlareOpacity.set(1);
  };

  const handleMouseLeave = () => {
    rawRotateX.set(0);
    rawRotateY.set(0);
    rawGlareOpacity.set(0);
  };

  return (
    <div className="perspective-1000">
      <motion.div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={
          prefersReducedMotion
            ? undefined
            : {
                rotateX,
                rotateY,
                transformStyle: 'preserve-3d',
              }
        }
        whileHover={
          prefersReducedMotion
            ? undefined
            : {
                y: -lift,
                boxShadow:
                  '0 18px 36px -14px rgba(15, 23, 42, 0.16), 0 6px 14px -6px rgba(30, 58, 138, 0.12)',
              }
        }
        transition={{ type: 'spring', stiffness: 320, damping: 24 }}
        className={`relative transition-colors ${className}`}
      >
        {!prefersReducedMotion && (
          <motion.div
            aria-hidden="true"
            style={{
              background: glareBackground,
              opacity: glareOpacity,
            }}
            className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]"
          />
        )}
        <div style={prefersReducedMotion ? undefined : { transform: 'translateZ(10px)' }}>
          {children}
        </div>
      </motion.div>
    </div>
  );
};

interface PortalTransition3DProps {
  transitionKey: string;
  children: React.ReactNode;
}

/**
 * Smooth 3D perspective transition when switching between portals or unlocking a portal.
 */
export const PortalTransition3D: React.FC<PortalTransition3DProps> = ({
  transitionKey,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="perspective-1200">
      <AnimatePresence mode="wait">
        <motion.div
          key={transitionKey}
          initial={
            prefersReducedMotion
              ? { opacity: 0 }
              : { opacity: 0, rotateX: 5, y: 16, scale: 0.988 }
          }
          animate={
            prefersReducedMotion
              ? { opacity: 1 }
              : { opacity: 1, rotateX: 0, y: 0, scale: 1 }
          }
          exit={
            prefersReducedMotion
              ? { opacity: 0 }
              : { opacity: 0, rotateX: -4, y: -12, scale: 0.99 }
          }
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          style={prefersReducedMotion ? undefined : { transformOrigin: 'top center' }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
}

/**
 * Smoothly animates numeric KPI transitions.
 */
export const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(value);
  const previousRef = useRef(value);

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplayValue(value);
      previousRef.current = value;
      return;
    }

    const start = previousRef.current;
    const end = value;
    if (start === end) {
      setDisplayValue(end);
      return;
    }

    const duration = 420;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = start + (end - start) * eased;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        previousRef.current = end;
        setDisplayValue(end);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, prefersReducedMotion]);

  const formatted =
    decimals > 0 ? displayValue.toFixed(decimals) : Math.round(displayValue).toString();

  return (
    <>
      {prefix}
      {formatted}
      {suffix}
    </>
  );
};

/**
 * Subtle spatial 3D grid & floating depth orbs behind the workspace.
 */
export const FloatingAmbientBackdrop: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Subtle tilted architectural grid floor */}
      <div className="ambient-3d-grid absolute inset-x-0 top-0 h-[520px] opacity-55" />

      {/* Soft depth orbs */}
      <motion.div
        animate={
          prefersReducedMotion
            ? undefined
            : { x: [0, 32, -16, 0], y: [0, -24, 18, 0], scale: [1, 1.06, 0.97, 1] }
        }
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -top-24 right-[10%] h-80 w-80 rounded-full bg-radial from-blue-500/12 via-indigo-400/5 to-transparent blur-3xl"
      />
      <motion.div
        animate={
          prefersReducedMotion
            ? undefined
            : { x: [0, -28, 20, 0], y: [0, 26, -18, 0], scale: [1, 0.95, 1.05, 1] }
        }
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute top-[38%] -left-24 h-72 w-72 rounded-full bg-radial from-teal-500/10 via-cyan-400/5 to-transparent blur-3xl"
      />
    </div>
  );
};

interface Modal3DProps {
  isOpen: boolean;
  onClose?: () => void;
  labelledBy?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

/**
 * Animated 3D perspective modal wrapper with backdrop blur fade.
 */
export const Modal3D: React.FC<Modal3DProps> = ({
  isOpen,
  onClose,
  labelledBy,
  children,
  maxWidthClass = 'max-w-lg',
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && onClose) onClose();
          }}
          className="perspective-1200 fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
        >
          <motion.div
            key="modal-surface"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.92, rotateX: 12, y: 24 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, scale: 1, rotateX: 0, y: 0 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.94, rotateX: -8, y: 16 }
            }
            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            style={prefersReducedMotion ? undefined : { transformStyle: 'preserve-3d' }}
            className={`w-full ${maxWidthClass}`}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

interface Drawer3DProps {
  isOpen: boolean;
  onClose?: () => void;
  labelledBy?: string;
  children: React.ReactNode;
}

/**
 * Animated 3D slide-over drawer wrapper.
 */
export const Drawer3D: React.FC<Drawer3DProps> = ({
  isOpen,
  onClose,
  labelledBy,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && onClose) onClose();
          }}
          className="perspective-1200 fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
        >
          <motion.div
            key="drawer-panel"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, x: '100%', rotateY: -8 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, x: 0, rotateY: 0 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, x: '100%', rotateY: -6 }
            }
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="flex h-full w-full max-w-xl"
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

