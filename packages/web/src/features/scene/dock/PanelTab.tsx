import type { IDockviewPanelHeaderProps } from "dockview-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { tabIcon, tabsFit } from "./tabTitles";

/**
 * A docked Panel's tab. dockview puts a tab's whole content inside its `role=tab` element, so a
 * close `<button>` there is a nested interactive control (axe `nested-interactive`, scene-ux 099).
 * The X is therefore a plain mouse affordance, hidden from assistive technology; closing from the
 * keyboard is the "Close Panel" button in the group header (GroupActions), and a middle click
 * closes too. Styled by dockview's default tab classes.
 */
export const PanelTab = ({ api, containerApi }: IDockviewPanelHeaderProps) => {
  const [title, setTitle] = useState(api.title);
  // Whole words while every tab of the group fits; otherwise an icon (the word is dropped whole, never cut).
  const [words, setWords] = useState(true);
  useEffect(() => {
    const measure = () => {
      const titles = api.group.panels.map((panel) => panel.title ?? panel.id);
      const width = api.group.width;
      // 0 is a group not measured yet (or jsdom): keep the words.
      setWords(width <= 0 || tabsFit(width, titles));
    };
    measure();
    const subscriptions = [containerApi.onDidLayoutChange(measure), api.onDidDimensionsChange(measure)];
    return () => subscriptions.forEach((subscription) => subscription.dispose());
  }, [api, containerApi]);
  const Icon = tabIcon(api.id);
  const middle = useRef(false);
  useEffect(() => {
    setTitle(api.title);
    const subscription = api.onDidTitleChange((event) => setTitle(event.title));
    return () => subscription.dispose();
  }, [api]);
  const close = (event: PointerEvent) => {
    event.preventDefault();
    api.close();
  };
  return (
    <div
      className="dv-default-tab"
      onPointerDown={(event) => {
        middle.current = event.button === 1;
      }}
      onPointerUp={(event) => {
        if (middle.current && event.button === 1) {
          middle.current = false;
          close(event);
        }
      }}
      onPointerLeave={() => {
        middle.current = false;
      }}
    >
      <span className="dv-default-tab-content" title={words ? undefined : title} aria-label={words ? undefined : title}>
        {words ? title : <Icon aria-hidden="true" size={14} />}
      </span>
      <span
        aria-hidden="true"
        className="dv-default-tab-action"
        onPointerDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.preventDefault();
          api.close();
        }}
      >
        <svg height="11" width="11" viewBox="0 0 28 28" focusable="false" className="dv-svg">
          <path d="M2.1 27.3L0 25.2L11.55 13.65L0 2.1L2.1 0L13.65 11.55L25.2 0L27.3 2.1L15.75 13.65L27.3 25.2L25.2 27.3L13.65 15.75L2.1 27.3Z" />
        </svg>
      </span>
    </div>
  );
};
