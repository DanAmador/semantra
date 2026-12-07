/**
 * The id an older document kept the timeline's collapse under, in
 * `panels.collapsedGroups`. Read only, to hydrate such a document: the collapse itself lives
 * in the sequence store (`timelineCollapsed`) and is written as `timelineCollapsed: true`.
 */
export const SEQUENCE_TIMELINE_GROUP_ID = "sequence-timeline";
