import type { IDockviewPanelHeaderProps } from "dockview-react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { THIN_GROUP_ID } from "./panelIds";
import { tabIcon, tabsFit } from "./tabTitles";

/** Whether this panel is the front (visible) tab of its group, even when another group has focus. */
const isFrontPanel = (api: IDockviewPanelHeaderProps["api"]): boolean => {
  if (api.group.activePanel) return api.group.activePanel.id === api.id;
  if (typeof api.isActive === "boolean") return api.isActive;
  return true;
};

/**
 * A docked Panel's tab. dockview puts a tab's whole content inside its `role=tab` element, so a
 * close `<button>` there is a nested interactive control (axe `nested-interactive`, scene-ux 099).
 * The X is therefore a plain mouse affordance, hidden from assistive technology; closing from the
 * keyboard is the "Close Panel" button in the group header (GroupActions), and a middle click
 * closes too. In the Thin Layout's side group, tabs are 40 px icon-only squares with no close mark
 * so clicking the rail always opens the Panel (ui-audit/326). On desktop, the front tab always
 * shows icon and word while the others drop to icons when all words do not fit (ui-audit/328).
 */
export const PanelTab = ({ api, containerApi }: IDockviewPanelHeaderProps) => {
  const [title, setTitle] = useState(api.title);
  const [groupId, setGroupId] = useState(() => api.group.id);
  const thinSide = groupId === THIN_GROUP_ID;
  const [front, setFront] = useState(() => isFrontPanel(api));
  // True when every tab in the group fits with its word; false drops inactive tabs to icons only.
  const [allFit, setAllFit] = useState(true);
  useEffect(() => {
    const syncGroup = () => setGroupId(api.group.id);
    syncGroup();
    const subscription = api.onDidGroupChange(syncGroup);
    return () => subscription.dispose();
  }, [api]);
  // The rail's look is the whole group's (dockTheme.css): the group element says so for its tabs and their strip.
  useLayoutEffect(() => {
    api.group.element?.toggleAttribute("data-thin-rail", api.group.id === THIN_GROUP_ID);
  }, [api, groupId]);
  useEffect(() => {
    const syncFront = () => setFront(isFrontPanel(api));
    syncFront();
    const subscriptions = [
      api.onDidActiveChange?.(syncFront),
      api.group.api?.onDidActivePanelChange?.(syncFront),
      containerApi.onDidLayoutChange(syncFront),
    ];
    return () => subscriptions.forEach((subscription) => subscription?.dispose());
  }, [api, containerApi, groupId]);
  useEffect(() => {
    const measure = () => {
      const titles = api.group.panels.map((panel) => panel.title ?? panel.id);
      const width = api.group.width;
      // 0 is a group not measured yet (or jsdom): keep the words.
      setAllFit(width <= 0 || tabsFit(width, titles));
    };
    measure();
    const subscriptions = [containerApi.onDidLayoutChange(measure), api.onDidDimensionsChange(measure)];
    return () => subscriptions.forEach((subscription) => subscription.dispose());
  }, [api, containerApi, groupId]);
  const showWord = !thinSide && (front || allFit);
  const showClose = !thinSide && allFit;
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
      data-thin-rail-tab={thinSide ? "" : undefined}
      data-no-close-mark={showClose ? undefined : ""}
      data-icon-only-tab={!thinSide && !showWord ? "" : undefined}
      title={showWord ? undefined : title}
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
      <span
        className="dv-default-tab-content"
        title={showWord ? undefined : title}
        aria-label={showWord ? undefined : title}
      >
        {showWord ? (
          <span className="inline-flex items-center gap-1.5">
            <Icon aria-hidden="true" size={14} className="shrink-0" />
            <span>{title}</span>
          </span>
        ) : (
          <Icon aria-hidden="true" size={thinSide ? 16 : 14} />
        )}
      </span>
      {showClose ? (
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
      ) : null}
    </div>
  );
};
