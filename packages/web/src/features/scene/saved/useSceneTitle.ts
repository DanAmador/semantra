import { useEffect } from "react";

/**
 * Names the browser tab after the Workspace the Scene holds (a saved Workspace's name, a share
 * link's), "Bridges · Semantra", and gives the old title back when it goes. No name: the page
 * keeps the title it has.
 */
export const useSceneTitle = (name: string | null | undefined): void => {
  useEffect(() => {
    const trimmed = name?.trim();
    if (!trimmed) return;
    const previous = document.title;
    document.title = `${trimmed} · Semantra`;
    return () => {
      document.title = previous;
    };
  }, [name]);
};
