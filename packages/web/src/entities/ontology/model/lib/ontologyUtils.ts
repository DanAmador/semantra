import type {
  LangString,
  Ontology,
  OntologyClass,
  OntologyDatatypeProperty,
  OntologyMetadata,
  OntologyObjectProperty,
} from "@semantra/core";

export type SearchMode = "node" | "link";

export interface ApplyOntologyToolbarModesArgs {
  value: readonly string[];
  isAnyNodeActive: boolean;
  isAnyLinkActive: boolean;
  nodeKinds: string[];
  linkKinds: string[];
  setAllNodeKindsActive: (kinds: string[], active: boolean) => void;
  setAllLinkKindsActive: (kinds: string[], active: boolean) => void;
}

export const applyOntologyToolbarModes = ({
  value,
  isAnyNodeActive,
  isAnyLinkActive,
  nodeKinds,
  linkKinds,
  setAllNodeKindsActive,
  setAllLinkKindsActive,
}: ApplyOntologyToolbarModesArgs) => {
  const nextModes = new Set<SearchMode>(
    value.filter((mode): mode is SearchMode => mode === "node" || mode === "link")
  );
  const hasNode = nextModes.has("node");
  const hasLink = nextModes.has("link");

  if (isAnyNodeActive !== hasNode && nodeKinds.length > 0) {
    setAllNodeKindsActive(nodeKinds, !isAnyNodeActive);
  }

  if (isAnyLinkActive !== hasLink && linkKinds.length > 0) {
    setAllLinkKindsActive(linkKinds, !isAnyLinkActive);
  }
};

export type NormalizedOntologyClass = Omit<OntologyClass, 'datatypeProperties'> & {
  id: string;
  datatypeProperties: NormalizedOntologyDatatypeProperty[];
};

export type NormalizedOntologyObjectProperty = Omit<OntologyObjectProperty, 'id' | 'domainId' | 'rangeId'> & {
  id: string;
  domainId?: string;
  rangeId?: string;
};

export type NormalizedOntologyDatatypeProperty = Omit<OntologyDatatypeProperty, 'id' | 'domainId'> & {
  id: string;
  domainId?: string;
};

export const DEFAULT_METADATA: OntologyMetadata = {
  name: "New Ontology",
  description: "",
  version: "0.1.0",
  namespace: "http://example.org/ontology/",
  namespaces: {
    owl: "http://www.w3.org/2002/07/owl#",
    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  rdfs: "http://www.w3.org/2000/01/rdf-schema#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
  },
};

export const createDefaultMetadata = (): OntologyMetadata => ({
  ...DEFAULT_METADATA,
  namespaces: { ...DEFAULT_METADATA.namespaces },
});

export const normalizeUri = (value?: string | string[]) => {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
};

export const stripPrefix = (value: string) => {
  const trimmed = value.trim();
  const parts = trimmed.split(":");
  return parts.length > 1 ? parts[parts.length - 1] : trimmed;
};

export const labelFromUri = (uri?: string, fallback?: string) => {
  if (!uri) return "";
  const trimmed = uri.replace(/[#/]+$/, "");
  const segments = trimmed.split(/[#/]/).filter(Boolean);
  // `fallback` lets a caller that wants an empty result for all-separator inputs
  // pass `""`; the default keeps the historical `|| uri` behavior.
  return segments[segments.length - 1] || (fallback ?? uri);
};

export const pickLabel = (labels: LangString[] | undefined, fallback = "Class") => {
  const candidate = labels?.[0]?.value?.trim();
  return candidate || fallback;
};

export const uniqueId = (base: string, used: Set<string>) => {
  const safeBase = base.replace(/\s+/g, "_") || "Entity";
  let candidate = safeBase;
  let idx = 1;
  while (used.has(candidate)) {
    candidate = `${safeBase}_${idx++}`;
  }
  used.add(candidate);
  return candidate;
};

const namespaceFromUri = (uri: string) => {
  const hashIndex = uri.lastIndexOf("#");
  if (hashIndex !== -1) return uri.slice(0, hashIndex + 1);
  const slashIndex = uri.lastIndexOf("/");
  return slashIndex !== -1 ? uri.slice(0, slashIndex + 1) : uri;
};

const prefixFromNamespace = (ns: string) => {
  const trimmed = ns.replace(/[#/]+$/, "");
  const parts = trimmed.split(/[#/]/).filter(Boolean);
  return stripPrefix(parts[parts.length - 1] || "ns").replace(/[^A-Za-z0-9_-]/g, "") || "ns";
};

export const ensureNamespace = (uri: string, namespaces: Record<string, string>) => {
  const ns = namespaceFromUri(uri);
  if (!ns) return namespaces;
  const alreadyExists = Object.values(namespaces).includes(ns);
  if (alreadyExists) return namespaces;
  const prefixBase = prefixFromNamespace(ns);
  const next = { ...namespaces };
  let candidate = prefixBase;
  let idx = 1;
  while (next[candidate] && next[candidate] !== ns) {
    candidate = `${prefixBase}${idx++}`;
  }
  next[candidate] = ns;
  return next;
};

export const withoutInternalClass = (cls: NormalizedOntologyClass): OntologyClass => {
  const { datatypeProperties, ...rest } = cls;
  return { ...rest, datatypeProperties };
};

export const withoutInternalObjectProperty = (prop: NormalizedOntologyObjectProperty): OntologyObjectProperty => {
  const { domainId, rangeId, ...rest } = prop;
  return rest;
};

export const withoutInternalDatatypeProperty = (prop: NormalizedOntologyDatatypeProperty): OntologyDatatypeProperty => {
  const { domainId, ...rest } = prop;
  return rest;
};

export const normalizeOntologyState = (ontology: Ontology) => {
  const namespaces = {
    ...DEFAULT_METADATA.namespaces,
    ...(ontology.metadata?.namespaces ?? {}),
  };
  const metadata: OntologyMetadata = {
    ...createDefaultMetadata(),
    ...ontology.metadata,
    namespaces,
  };

  const classes: Record<string, NormalizedOntologyClass> = {};
  const objectProperties: Record<string, NormalizedOntologyObjectProperty> = {};
  const datatypeProperties: Record<string, NormalizedOntologyDatatypeProperty> = {};
  const uriToId: Record<string, string> = {};
  const usedIds = new Set<string>();

  // Resolves a class reference that may be a local class key ("Character") or a full URI.
  const resolveClassReference = (ref?: string): string | undefined => {
    if (!ref) return undefined;
    const cls = (ontology.classes ?? {})[ref];
    if (cls) return normalizeUri(cls.uri || ref);
    return normalizeUri(ref);
  };

  const ensureClassForUri = (uri?: string) => {
    const normalizedUri = normalizeUri(uri);
    if (!normalizedUri) return undefined;
    if (uriToId[normalizedUri]) {
      return uriToId[normalizedUri];
    }
    const localId = uniqueId(stripPrefix(labelFromUri(normalizedUri) || normalizedUri), usedIds);
    const label = labelFromUri(normalizedUri) || localId;
    classes[localId] = {
      id: localId,
      uri: normalizedUri,
      type: "owl:Class",
      "rdfs:label": [{ value: label, lang: "en" }],
      datatypeProperties: [],
    };
    uriToId[normalizedUri] = localId;
    const nextNamespaces = ensureNamespace(normalizedUri, namespaces);
    metadata.namespaces = nextNamespaces;
    Object.assign(namespaces, nextNamespaces);
    return localId;
  };

  Object.entries(ontology.classes ?? {}).forEach(([rawKey, cls]) => {
    const uri = normalizeUri(cls.uri || rawKey);
    if (!uri) return;
    const label = pickLabel(cls["rdfs:label"], labelFromUri(uri) || stripPrefix(rawKey));
    const existingId = uriToId[uri];
    const localId = existingId ?? uniqueId(stripPrefix(rawKey || label || labelFromUri(uri)), usedIds);
    const subclassOf = normalizeUri(cls["rdfs:subClassOf"]);
    if (subclassOf) {
      ensureClassForUri(subclassOf);
    }
    classes[localId] = {
      ...cls,
      id: localId,
      uri,
      type: "owl:Class",
      "rdfs:label": cls["rdfs:label"]?.length ? cls["rdfs:label"] : [{ value: label, lang: "en" }],
      "rdfs:subClassOf": subclassOf || undefined,
      datatypeProperties: classes[localId]?.datatypeProperties ?? [],
    };
    if (existingId && existingId !== localId) {
      delete classes[existingId];
    }
    uriToId[uri] = localId;
    const nextNamespaces = ensureNamespace(uri, namespaces);
    metadata.namespaces = nextNamespaces;
    Object.assign(namespaces, nextNamespaces);
  });

  Object.entries(ontology.datatypeProperties ?? {}).forEach(([rawKey, prop]) => {
    const uri = normalizeUri(prop.uri || rawKey);
    if (!uri) return;
    const domainUri = resolveClassReference(prop["rdfs:domain"]);
    const rangeUri = normalizeUri(prop["rdfs:range"]);
    const label = pickLabel(prop["rdfs:label"], labelFromUri(uri) || stripPrefix(rawKey));
    const id = uniqueId(stripPrefix(rawKey || label || labelFromUri(uri)), usedIds);
    const domainId = ensureClassForUri(domainUri);
    const normalized: NormalizedOntologyDatatypeProperty = {
      ...prop,
      id,
      uri,
      type: "owl:DatatypeProperty",
      "rdfs:label": prop["rdfs:label"]?.length ? prop["rdfs:label"] : [{ value: label, lang: "en" }],
      "rdfs:domain": domainUri,
      "rdfs:range": rangeUri,
      domainId,
    };
    datatypeProperties[id] = normalized;
    if (domainId && classes[domainId]) {
      classes[domainId].datatypeProperties.push(normalized);
    }
    const nextNamespaces = ensureNamespace(uri, namespaces);
    metadata.namespaces = nextNamespaces;
    Object.assign(namespaces, nextNamespaces);
  });

  Object.entries(ontology.objectProperties ?? {}).forEach(([rawKey, prop]) => {
    const uri = normalizeUri(prop.uri || rawKey);
    if (!uri) return;
    const domainUri = resolveClassReference(prop["rdfs:domain"]);
    const rangeUri = resolveClassReference(prop["rdfs:range"]);
    const domainId = ensureClassForUri(domainUri);
    const rangeId = ensureClassForUri(rangeUri);
    const label = pickLabel(prop["rdfs:label"], labelFromUri(uri) || stripPrefix(rawKey));
    const id = uniqueId(stripPrefix(rawKey || label || labelFromUri(uri) || "ObjectProperty"), usedIds);
    objectProperties[id] = {
      ...prop,
      id,
      uri,
      type: "owl:ObjectProperty",
      "rdfs:label": prop["rdfs:label"]?.length ? prop["rdfs:label"] : [{ value: label, lang: "en" }],
      "rdfs:domain": domainUri,
      "rdfs:range": rangeUri,
      domainId,
      rangeId,
    };
    const nextNamespaces = ensureNamespace(uri, namespaces);
    metadata.namespaces = nextNamespaces;
    Object.assign(namespaces, nextNamespaces);
  });

  return { metadata, namespaces, classes, objectProperties, datatypeProperties, uriToId };
};
