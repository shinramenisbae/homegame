import { createContext, useContext } from 'react';

/* Animations are on by default, even where the system asks for reduced motion
 * (many Windows and phone setups report it without the owner choosing it).
 * The in-page switch turns them off and is remembered. */

const MOTION_KEY = 'tribe-wrapped-motion';

export function initialMotion(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) !== 'off';
  } catch { /* private mode */ }
  return true;
}

export function saveMotion(on: boolean) {
  try { localStorage.setItem(MOTION_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

export const MotionContext = createContext(true);
export const useMotion = () => useContext(MotionContext);
