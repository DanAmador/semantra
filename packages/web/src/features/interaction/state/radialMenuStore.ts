import type { Vector3Like } from "three";
import { create } from "zustand";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { ScreenPosition } from "@/features/interaction/types";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

export type RadialMenuMode =
  | "node"
  | "edge"
  | "group"
  | "canvas"
  | "gravitySink"
  | "semanticSink"
  | null;

export type NonNullRadialMenuMode = Exclude<RadialMenuMode, null>;

const MENU_PRIORITIES: Record<NonNullRadialMenuMode, number> = {
  node: 3,
  gravitySink: 3,
  semanticSink: 3,
  edge: 2,
  group: 2,
  canvas: 1,
};


const RECENT_MENU_WINDOW_MS = 1000;
const MENU_LOCK_REASON = "radial-menu-open";

interface MenuRequest {
  worldPosition: Vector3Like;
  screenPosition: ScreenPosition;
  mode: NonNullRadialMenuMode;
  targetId: string | null;
  targetData: unknown;
  priority: number;
  timestamp: number;
}

interface RadialMenuState {
  isOpen: boolean;
  worldPosition: Vector3Like;
  screenPosition: ScreenPosition;
  mode: RadialMenuMode;
  currentPriority: number;
  currentOpenedAt: number | null;
  targetId: string | null;
  targetData: unknown;
  pendingMenus: MenuRequest[];
  openMenu: (
    worldPosition: Vector3Like,
    screenPosition: ScreenPosition,
    mode: RadialMenuMode,
    targetId?: string | null,
    targetData?: unknown
  ) => void;
  closeMenu: () => void;
}

/** A magnet's menu can wait behind a note's, whose picked row may take that magnet away ("Similar notes"). */
const targetIsGone = ({ mode, targetId }: MenuRequest) =>
  mode === "semanticSink" && !useNamedQueryStore.getState().queries.some(({ id }) => id === targetId);

const sortMenusWithRecency = (menus: MenuRequest[], now: number) => {
  return [...menus].sort((a, b) => {
    const priorityDiff = b.priority - a.priority;
    if (priorityDiff !== 0) return priorityDiff;

    // If priorities are equal, favor newer requests when they're at least a second fresher
    const ageA = now - a.timestamp;
    const ageB = now - b.timestamp;
    if (Math.abs(ageA - ageB) >= RECENT_MENU_WINDOW_MS) {
      return ageA - ageB; // older (larger age) goes after newer
    }

    // Deterministic fallback (newer first) to keep ordering stable
    return b.timestamp - a.timestamp;
  });
};

export const useRadialMenuStore = create<RadialMenuState>((set, get) => ({
  isOpen: false,
  worldPosition: { x: 0, y: 0, z: 0 },
  screenPosition: { x: 0, y: 0 },
  mode: null,
  currentPriority: 0,
  currentOpenedAt: null,
  targetId: null,
  targetData: null,
  pendingMenus: [],
  openMenu: (worldPosition, screenPosition, mode, targetId = null, targetData = null) => {
    if (!mode) return;
    const state = get();
    const sameTarget =
      targetId !== null && state.targetId !== null
        ? state.targetId === targetId
        : targetId === null && state.targetId === null;
    const samePosition =
      Math.abs(state.worldPosition.x - worldPosition.x) < 0.001 &&
      Math.abs(state.worldPosition.y - worldPosition.y) < 0.001 &&
      Math.abs((state.worldPosition.z ?? 0) - (worldPosition.z ?? 0)) < 0.001;
    if ((sameTarget || (targetId === null && samePosition)) && state.isOpen) {
      state.closeMenu();
      return;
    }

    const now = Date.now();
    const newRequest: MenuRequest = {
      worldPosition: { x: worldPosition.x, y: worldPosition.y, z: worldPosition.z ?? 0 },
      screenPosition,
      mode,
      targetId: targetId ?? null,
      targetData: targetData ?? null,
      priority: MENU_PRIORITIES[mode],
      timestamp: now,
    };
    if (!state.isOpen || !state.mode) {
      set({
        isOpen: true,
        worldPosition: newRequest.worldPosition,
        screenPosition: newRequest.screenPosition,
        mode: newRequest.mode,
        currentPriority: newRequest.priority,
        currentOpenedAt: newRequest.timestamp,
        targetId: newRequest.targetId,
        targetData: newRequest.targetData,
        pendingMenus: [],
      });
      useCameraControlsStore.getState().requestCameraLock(MENU_LOCK_REASON);
      return;
    }

    const currentPriority =
      state.currentPriority ?? (state.mode ? MENU_PRIORITIES[state.mode] : 0);
    const currentOpenedAt = state.currentOpenedAt ?? now;
    const currentIsStale = now - currentOpenedAt >= RECENT_MENU_WINDOW_MS;

    if (
      newRequest.priority > currentPriority ||
      (newRequest.priority === currentPriority && currentIsStale)
    ) {
      set({
        isOpen: true,
        worldPosition: newRequest.worldPosition,
        screenPosition: newRequest.screenPosition,
        mode: newRequest.mode,
        currentPriority: newRequest.priority,
        currentOpenedAt: newRequest.timestamp,
        targetId: newRequest.targetId,
        targetData: newRequest.targetData,
        pendingMenus: [],
      });
      useCameraControlsStore.getState().requestCameraLock(MENU_LOCK_REASON);
    } else {
      const updatedQueue = sortMenusWithRecency(
        [...state.pendingMenus, newRequest],
        now
      );
      set({ pendingMenus: updatedQueue });
    }
  },
  closeMenu: () => {
    const state = get();
    const queue = sortMenusWithRecency(
      state.pendingMenus.filter((menu) => !targetIsGone(menu)),
      Date.now()
    );

    if (queue.length > 0) {
      const nextMenu = queue[0];
      const remainingQueue = queue.slice(1);

      set({
        isOpen: true,
        worldPosition: nextMenu.worldPosition,
        screenPosition: nextMenu.screenPosition,
        mode: nextMenu.mode,
        currentPriority: nextMenu.priority,
        currentOpenedAt: nextMenu.timestamp,
        targetId: nextMenu.targetId,
        targetData: nextMenu.targetData,
        pendingMenus: remainingQueue,
      });
      useCameraControlsStore.getState().requestCameraLock(MENU_LOCK_REASON);
    } else {
      set({
        isOpen: false,
        mode: null,
        currentPriority: 0,
        currentOpenedAt: null,
        targetId: null,
        targetData: null,
        pendingMenus: [],
      });
      useCameraControlsStore.getState().releaseCameraLock(MENU_LOCK_REASON);
    }
  },
}));
