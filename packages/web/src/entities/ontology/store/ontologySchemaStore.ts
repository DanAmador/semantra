import type { 
  OntologyClass, 
  OntologyObjectProperty, 
  OntologyDatatypeProperty, 
  OntologyMetadata,
  Ontology
} from "@semantra/core";
import iwanthue from "iwanthue";
import { create } from "zustand";

import {
  createDefaultMetadata,
  DEFAULT_METADATA,
  normalizeOntologyState,
  labelFromUri,
  normalizeUri,
  uniqueId,
  stripPrefix,
  ensureNamespace,
  pickLabel,
  withoutInternalClass,
  withoutInternalObjectProperty,
  withoutInternalDatatypeProperty,
  type NormalizedOntologyClass,
  type NormalizedOntologyDatatypeProperty,
  type NormalizedOntologyObjectProperty,
} from "../model/lib/ontologyUtils";

interface OntologySchemaState {
  classes: Record<string, NormalizedOntologyClass>;
  objectProperties: Record<string, NormalizedOntologyObjectProperty>;
  datatypeProperties: Record<string, NormalizedOntologyDatatypeProperty>;
  metadata: OntologyMetadata;
  namespaces: Record<string, string>;
  uriToId: Record<string, string>;

  nodeTags: Set<string>;
  linkTags: Set<string>;
  nodeColorMap: Record<string, string>;

  setNodeTags: (tags: string[]) => void;
  setLinkTags: (tags: string[]) => void;
  addNodeTag: (kind: string) => void;
  generateNodeColorPalette: () => void;
  getNodeColor: (kind: string | null | undefined) => string;
  
  setMetadata: (metadata: Partial<OntologyMetadata>) => void;
  clearOntology: () => void;
  loadOntology: (ontology: Ontology) => void;
  
  addClass: (input: { label: string; uri?: string; parentId?: string; parentUri?: string; datatypeProperties?: OntologyDatatypeProperty[] }) => NormalizedOntologyClass;
  setSubclass: (childId: string, parentId?: string) => void;
  addObjectProperty: (input: { label: string; uri?: string; domainId: string; rangeId: string }) => NormalizedOntologyObjectProperty | null;
  attachDatatypeProperty: (classId: string, property: OntologyDatatypeProperty) => NormalizedOntologyDatatypeProperty | null;
  addDatatypeProperty: (classId: string, input: { label: string; uri?: string; range?: string; comment?: string }) => NormalizedOntologyDatatypeProperty | null;
  updateDatatypeProperty: (id: string, input: { label?: string; uri?: string; range?: string; comment?: string }) => void;
  removeDatatypeProperty: (id: string) => void;
  
  updateClassLabel: (id: string, label: string) => void;
  updateClassUri: (id: string, uri: string) => void;
  updateClassComment: (id: string, comment: string) => void;
  removeClass: (id: string) => void;
  updateObjectPropertyLabel: (id: string, label: string) => void;
  updateObjectPropertyUri: (id: string, uri: string) => void;
  removeObjectProperty: (id: string) => void;
  
  toOntologyJSON: (scopeIds?: Set<string>) => Ontology;
}

const DEFAULT_COLOR = "#94a3b8";

const FALLBACK_PALETTE = [
  "#3b82f6",
  "#ef4444",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#06b6d4",
  "#d946ef",
];

// Seeded so the same count always yields the same colors; callers preserve existing
// per-tag assignments for cross-count stability.
const buildNodePalette = (count: number): string[] => {
  try {
    return iwanthue(count, { clustering: "force-vector", seed: "node-tags" });
  } catch {
    return Array.from(
      { length: count },
      (_, i) => FALLBACK_PALETTE[i % FALLBACK_PALETTE.length],
    );
  }
};

/** Defensively coerce a possibly-array/possibly-Set tag value into a Set. */
const asTagSet = (value: unknown): Set<string> =>
  value instanceof Set ? (value as Set<string>) : new Set(Array.isArray(value) ? (value as string[]) : []);

// Merges a precomputed `nextNamespaces` into both the top-level `namespaces` slice and
// `metadata.namespaces`, matching the pairing repeated across the mutation actions below.
const withNamespaces = (
  metadata: OntologyMetadata,
  nextNamespaces: Record<string, string>,
): { namespaces: Record<string, string>; metadata: OntologyMetadata } => ({
  namespaces: nextNamespaces,
  metadata: { ...metadata, namespaces: nextNamespaces },
});

export const useOntologySchemaStore = create<OntologySchemaState>((set, get) => ({
  classes: {},
  objectProperties: {},
  datatypeProperties: {},
  metadata: createDefaultMetadata(),
  namespaces: { ...DEFAULT_METADATA.namespaces },
  uriToId: {},
  nodeTags: new Set(),
  linkTags: new Set(),
  nodeColorMap: {},

  setNodeTags: (tags) => {
    const currentTags = get().nodeTags;
    const currentTagsSet = asTagSet(currentTags);
    const newTags = new Set(tags);
    set({ nodeTags: newTags });
    // Always regenerate colors if tags change or if color map is empty
    const hasNewTags = tags.some((tag) => !currentTagsSet.has(tag));
    const hasRemovedTags = Array.from(currentTagsSet).some(tag => !newTags.has(tag));
    const isColorMapEmpty = Object.keys(get().nodeColorMap).length === 0;
    
    if (hasNewTags || hasRemovedTags || isColorMapEmpty) {
      get().generateNodeColorPalette();
    }
  },

  setLinkTags: (tags) => {
    set({ linkTags: new Set(tags) });
  },

  addNodeTag: (kind) => {
    const { nodeTags } = get();
    const nodeTagsSet = asTagSet(nodeTags);
    if (nodeTagsSet.has(kind)) return;
    const newTags = new Set(nodeTagsSet);
    newTags.add(kind);
    set({ nodeTags: newTags });
    get().generateNodeColorPalette();
  },

  generateNodeColorPalette: () => {
    const { nodeTags, nodeColorMap } = get();
    const nodeTagsSet = asTagSet(nodeTags);
    const tagArray = Array.from(nodeTagsSet).sort();

    if (tagArray.length === 0) {
      if (Object.keys(nodeColorMap).length > 0) set({ nodeColorMap: {} });
      return;
    }

    // A tag's color is assigned once and never changes while it stays present, so
    // expanding the graph can't reshuffle the palette of types already on screen.
    const newTags = tagArray.filter((tag) => !nodeColorMap[tag]);
    if (newTags.length === 0) return;

    const palette = buildNodePalette(tagArray.length);
    const usedColors = new Set(Object.values(nodeColorMap));
    // Prefer palette entries not already taken; fall back to a rotating index if exhausted.
    const availableColors = palette.filter((color) => !usedColors.has(color));

    const colorMap = { ...nodeColorMap };
    newTags.forEach((tag, index) => {
      colorMap[tag] =
        availableColors[index] ?? palette[index % palette.length] ?? DEFAULT_COLOR;
    });

    set({ nodeColorMap: colorMap });
  },

  getNodeColor: (kind) => {
    if (!kind) return DEFAULT_COLOR;
    const { nodeColorMap } = get();
    return nodeColorMap[kind] ?? DEFAULT_COLOR;
  },

  setMetadata: (metadata) => {
    set((state) => {
      const mergedNamespaces = metadata.namespaces
        ? { ...state.namespaces, ...metadata.namespaces }
        : state.namespaces;
      return {
        metadata: {
          ...state.metadata,
          ...metadata,
          namespaces: mergedNamespaces,
        },
        namespaces: mergedNamespaces,
      };
    });
  },

  clearOntology: () =>
    set({
      metadata: createDefaultMetadata(),
      namespaces: { ...DEFAULT_METADATA.namespaces },
      classes: {},
      objectProperties: {},
      datatypeProperties: {},
      uriToId: {},
      nodeTags: new Set(),
      linkTags: new Set(),
      nodeColorMap: {},
    }),

  loadOntology: (ontology) => {
    const normalized = normalizeOntologyState(ontology);
    set((state) => ({
      ...state,
      metadata: normalized.metadata,
      namespaces: normalized.namespaces,
      classes: normalized.classes,
      objectProperties: normalized.objectProperties,
      datatypeProperties: normalized.datatypeProperties,
      uriToId: normalized.uriToId,
    }));
    const nodeKinds = new Set<string>();
    Object.values(normalized.classes).forEach((cls) => {
      if (cls.uri) nodeKinds.add(labelFromUri(cls.uri));
    });
    const linkKinds = new Set<string>();
    Object.values(normalized.objectProperties).forEach((prop) => {
      if (prop.uri) linkKinds.add(labelFromUri(prop.uri));
    });
    set({ nodeTags: nodeKinds, linkTags: linkKinds });
    get().generateNodeColorPalette();
  },

  addClass: (input) => {
    const { metadata, classes, namespaces, uriToId } = get();
    const usedIds = new Set<string>(Object.keys(classes));
    const label = input.label?.trim() || "Class";
    const uri = normalizeUri(input.uri) || `${metadata.namespace}${label}`;
    const id = uniqueId(stripPrefix(labelFromUri(uri) || label), usedIds);
    const parentUri = input.parentUri || (input.parentId ? classes[input.parentId]?.uri : undefined);
    const nextNamespaces = ensureNamespace(uri, namespaces);
    const classEntry: NormalizedOntologyClass = {
      id,
      uri,
      type: "owl:Class",
      "rdfs:label": [{ value: label, lang: "en" }],
      "rdfs:subClassOf": parentUri ? normalizeUri(parentUri) : undefined,
      datatypeProperties: [],
    };
    const nextClasses = { ...classes, [id]: classEntry };
    const nextUriToId = { ...uriToId, [uri]: id };
    set({
      classes: nextClasses,
      ...withNamespaces(metadata, nextNamespaces),
      uriToId: nextUriToId,
    });
    if (input.datatypeProperties?.length) {
      input.datatypeProperties.forEach((prop) => get().attachDatatypeProperty(id, prop));
    }
    return classEntry;
  },

  setSubclass: (childId, parentId) => {
    const { classes } = get();
    const child = classes[childId];
    if (!child) return;
    const parentUri = parentId ? classes[parentId]?.uri : undefined;
    set({
      classes: {
        ...classes,
        [childId]: {
          ...child,
          "rdfs:subClassOf": parentUri,
        },
      },
    });
  },

  addObjectProperty: (input) => {
    const { classes, objectProperties, metadata, namespaces } = get();
    const domainClass = classes[input.domainId];
    const rangeClass = classes[input.rangeId];
    if (!domainClass || !rangeClass) return null;
    const usedIds = new Set<string>(Object.keys(objectProperties));
    const label = input.label?.trim() || "property";
    const uri = normalizeUri(input.uri) || `${metadata.namespace}${label}`;
    const id = uniqueId(stripPrefix(labelFromUri(uri) || label), usedIds);
    const nextNamespaces = ensureNamespace(uri, namespaces);
    const normalized: NormalizedOntologyObjectProperty = {
      id,
      uri,
      type: "owl:ObjectProperty",
      "rdfs:label": [{ value: label, lang: "en" }],
      "rdfs:domain": domainClass.uri,
      "rdfs:range": rangeClass.uri,
      domainId: domainClass.id,
      rangeId: rangeClass.id,
    };
    set({
      objectProperties: { ...objectProperties, [id]: normalized },
      ...withNamespaces(metadata, nextNamespaces),
    });
    return normalized;
  },

  attachDatatypeProperty: (classId, property) => {
    const { classes, datatypeProperties, metadata, namespaces } = get();
    const cls = classes[classId];
    if (!cls) return null;
    const usedIds = new Set<string>(Object.keys(datatypeProperties));
    const uri = normalizeUri(property.uri) || `${metadata.namespace}${property.id ?? property["rdfs:label"]?.[0]?.value ?? "datatypeProperty"}`;
    const label = pickLabel(property["rdfs:label"], labelFromUri(uri) || property.id || "datatypeProperty");
    const id = uniqueId(stripPrefix(property.id || label), usedIds);
    const nextNamespaces = ensureNamespace(uri, namespaces);
    const normalized: NormalizedOntologyDatatypeProperty = {
      ...property,
      id,
      uri,
      type: "owl:DatatypeProperty",
      "rdfs:label": property["rdfs:label"]?.length ? property["rdfs:label"] : [{ value: label, lang: "en" }],
      "rdfs:domain": cls.uri,
      domainId: cls.id,
    };
    const nextDatatype = { ...datatypeProperties, [id]: normalized };
    set({
      datatypeProperties: nextDatatype,
      classes: {
        ...classes,
        [classId]: {
          ...cls,
          datatypeProperties: [...cls.datatypeProperties, normalized],
        },
      },
      ...withNamespaces(metadata, nextNamespaces),
    });
    return normalized;
  },

  addDatatypeProperty: (classId, input) => {
    const { metadata } = get();
    const label = input.label?.trim() || "property";
    return get().attachDatatypeProperty(classId, {
      uri: input.uri?.trim() || `${metadata.namespace}${label}`,
      type: "owl:DatatypeProperty",
      "rdfs:label": [{ value: label, lang: "en" }],
      "rdfs:range": input.range?.trim() || "xsd:string",
      "rdfs:comment": input.comment?.trim() ? [{ value: input.comment.trim(), lang: "en" }] : undefined,
    });
  },

  updateDatatypeProperty: (id, input) => {
    const { datatypeProperties, classes, metadata, namespaces } = get();
    const prop = datatypeProperties[id];
    if (!prop) return;
    const label = input.label?.trim() || pickLabel(prop["rdfs:label"], id);
    const shouldRewriteUri = prop.uri?.startsWith(metadata.namespace);
    const uri = normalizeUri(input.uri) || (shouldRewriteUri ? `${metadata.namespace}${label}` : prop.uri);
    const nextNamespaces = uri ? ensureNamespace(uri, namespaces) : namespaces;
    const updated: NormalizedOntologyDatatypeProperty = {
      ...prop,
      uri,
      "rdfs:label": [{ value: label, lang: "en" }],
      "rdfs:range": input.range?.trim() || prop["rdfs:range"] || "xsd:string",
      "rdfs:comment": input.comment === undefined
        ? prop["rdfs:comment"]
        : input.comment.trim()
          ? [{ value: input.comment.trim(), lang: "en" }]
          : undefined,
    };

    const nextClasses = { ...classes };
    if (updated.domainId && nextClasses[updated.domainId]) {
      nextClasses[updated.domainId] = {
        ...nextClasses[updated.domainId],
        datatypeProperties: nextClasses[updated.domainId].datatypeProperties.map((candidate) =>
          candidate.id === id ? updated : candidate
        ),
      };
    }

    set({
      datatypeProperties: {
        ...datatypeProperties,
        [id]: updated,
      },
      classes: nextClasses,
      ...withNamespaces(metadata, nextNamespaces),
    });
  },

  removeDatatypeProperty: (id) => {
    const { datatypeProperties, classes } = get();
    const prop = datatypeProperties[id];
    if (!prop) return;
    const nextDatatypeProperties = { ...datatypeProperties };
    delete nextDatatypeProperties[id];
    const nextClasses = { ...classes };
    if (prop.domainId && nextClasses[prop.domainId]) {
      nextClasses[prop.domainId] = {
        ...nextClasses[prop.domainId],
        datatypeProperties: nextClasses[prop.domainId].datatypeProperties.filter((candidate) => candidate.id !== id),
      };
    }
    set({
      datatypeProperties: nextDatatypeProperties,
      classes: nextClasses,
    });
  },

  updateClassUri: (id, uri) => {
    const normalizedUri = normalizeUri(uri);
    const { classes, objectProperties, uriToId, namespaces, metadata, datatypeProperties } = get();
    const cls = classes[id];
    if (!cls || !normalizedUri) return;
    const previousUri = cls.uri;
    const nextNamespaces = ensureNamespace(normalizedUri, namespaces);

    const updatedClass: NormalizedOntologyClass = {
      ...cls,
      uri: normalizedUri,
    };

    const nextClasses: Record<string, NormalizedOntologyClass> = {
      ...classes,
      [id]: {
        ...updatedClass,
        datatypeProperties: updatedClass.datatypeProperties.map((dp: NormalizedOntologyDatatypeProperty) => ({
          ...dp,
          "rdfs:domain": normalizedUri,
        })),
      },
    };

    Object.entries(nextClasses).forEach(([classId, candidate]) => {
      if (classId === id) return;
      if (normalizeUri(candidate["rdfs:subClassOf"]) === previousUri) {
        nextClasses[classId] = {
          ...candidate,
          "rdfs:subClassOf": normalizedUri,
        };
      }
    });

    const nextObjectProps: Record<string, NormalizedOntologyObjectProperty> = {
      ...objectProperties,
    };
    Object.entries(nextObjectProps).forEach(([propId, prop]) => {
      if (prop.domainId === id) {
        nextObjectProps[propId] = { ...prop, "rdfs:domain": normalizedUri };
      }
      if (prop.rangeId === id) {
        nextObjectProps[propId] = { ...nextObjectProps[propId], "rdfs:range": normalizedUri };
      }
    });

    const nextDatatypeProps: Record<string, NormalizedOntologyDatatypeProperty> = {
      ...datatypeProperties,
    };
    Object.entries(nextDatatypeProps).forEach(([propId, prop]) => {
      if (prop.domainId === id) {
        nextDatatypeProps[propId] = { ...prop, "rdfs:domain": normalizedUri };
      }
    });

    const nextUriToId = { ...uriToId };
    delete nextUriToId[previousUri];
    nextUriToId[normalizedUri] = id;

    set({
      classes: nextClasses,
      objectProperties: nextObjectProps,
      datatypeProperties: nextDatatypeProps,
      uriToId: nextUriToId,
      ...withNamespaces(metadata, nextNamespaces),
    });
  },

  updateClassLabel: (id, label) => {
    const { classes, metadata } = get();
    const cls = classes[id];
    if (!cls) return;
    const nextLabel = label?.trim() || pickLabel(cls["rdfs:label"], cls.id);
    const shouldRewriteUri = cls.uri?.startsWith(metadata.namespace);
    const desiredUri = shouldRewriteUri ? `${metadata.namespace}${nextLabel}` : cls.uri;
    set({
      classes: {
        ...classes,
        [id]: {
          ...cls,
          uri: desiredUri,
          "rdfs:label": [{ value: nextLabel, lang: "en" }],
        },
      },
    });
    if (desiredUri !== cls.uri) {
      get().updateClassUri(id, desiredUri);
    }
  },

  updateClassComment: (id, comment) => {
    const { classes } = get();
    const cls = classes[id];
    if (!cls) return;
    const trimmed = comment.trim();
    set({
      classes: {
        ...classes,
        [id]: {
          ...cls,
          "rdfs:comment": trimmed ? [{ value: trimmed, lang: "en" }] : undefined,
        },
      },
    });
  },

  removeClass: (id) => {
    const { classes, objectProperties, datatypeProperties, uriToId } = get();
    const cls = classes[id];
    if (!cls) return;

    const nextClasses: Record<string, NormalizedOntologyClass> = {};
    Object.entries(classes).forEach(([classId, candidate]) => {
      if (classId === id) return;
      nextClasses[classId] = normalizeUri(candidate["rdfs:subClassOf"]) === cls.uri
        ? { ...candidate, "rdfs:subClassOf": undefined }
        : candidate;
    });

    const nextObjectProperties: Record<string, NormalizedOntologyObjectProperty> = {};
    Object.entries(objectProperties).forEach(([propId, prop]) => {
      if (prop.domainId === id || prop.rangeId === id) return;
      nextObjectProperties[propId] = prop;
    });

    const nextDatatypeProperties: Record<string, NormalizedOntologyDatatypeProperty> = {};
    Object.entries(datatypeProperties).forEach(([propId, prop]) => {
      if (prop.domainId === id) return;
      nextDatatypeProperties[propId] = prop;
    });

    const nextUriToId = { ...uriToId };
    delete nextUriToId[cls.uri];

    set({
      classes: nextClasses,
      objectProperties: nextObjectProperties,
      datatypeProperties: nextDatatypeProperties,
      uriToId: nextUriToId,
    });
  },

  updateObjectPropertyUri: (id, uri) => {
    const normalizedUri = normalizeUri(uri);
    const { objectProperties, namespaces, metadata } = get();
    const prop = objectProperties[id];
    if (!prop || !normalizedUri) return;
    const nextNamespaces = ensureNamespace(normalizedUri, namespaces);
    set({
      objectProperties: {
        ...objectProperties,
        [id]: {
          ...prop,
          uri: normalizedUri,
        },
      },
      ...withNamespaces(metadata, nextNamespaces),
    });
  },

  updateObjectPropertyLabel: (id, label) => {
    const { objectProperties, metadata } = get();
    const prop = objectProperties[id];
    if (!prop) return;
    const nextLabel = label?.trim() || pickLabel(prop["rdfs:label"], id);
    const shouldRewriteUri = prop.uri?.startsWith(metadata.namespace);
    const desiredUri = shouldRewriteUri ? `${metadata.namespace}${nextLabel}` : prop.uri;
    set({
      objectProperties: {
        ...objectProperties,
        [id]: {
          ...prop,
          uri: desiredUri,
          "rdfs:label": [{ value: nextLabel, lang: "en" }],
        },
      },
    });
    if (desiredUri !== prop.uri) {
      get().updateObjectPropertyUri(id, desiredUri);
    }
  },

  removeObjectProperty: (id) => {
    const { objectProperties } = get();
    if (!objectProperties[id]) return;
    const next = { ...objectProperties };
    delete next[id];
    set({ objectProperties: next });
  },

  toOntologyJSON: (scopeIds) => {
    const { metadata, namespaces, classes, objectProperties, datatypeProperties } = get();
    const scoped = scopeIds ?? new Set<string>(Object.keys(classes));
    const classesOut: Record<string, OntologyClass> = {};
    scoped.forEach((classId) => {
      const cls = classes[classId];
      if (cls) {
        classesOut[classId] = withoutInternalClass(cls);
      }
    });

    const objectPropsOut: Record<string, OntologyObjectProperty> = {};
    Object.entries(objectProperties).forEach(([propId, prop]) => {
      if (
        !scopeIds ||
        (prop.domainId && prop.rangeId && scoped.has(prop.domainId) && scoped.has(prop.rangeId))
      ) {
        objectPropsOut[propId] = withoutInternalObjectProperty(prop);
      }
    });

    const datatypeOut: Record<string, OntologyDatatypeProperty> = {};
    Object.entries(datatypeProperties).forEach(([propId, prop]) => {
      if (!scopeIds || (prop.domainId && scoped.has(prop.domainId))) {
        datatypeOut[propId] = withoutInternalDatatypeProperty(prop);
      }
    });

    return {
      metadata: { ...metadata, namespaces },
      classes: classesOut,
      objectProperties: objectPropsOut,
      datatypeProperties: datatypeOut,
    };
  },
}));
