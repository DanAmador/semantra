/**
 * RDF/XML (`.rdf`, `.owl`) read as a node-link graph, so a dropped RDF file imports like any graph
 * file: its Mapping and Blueprint are inferred from the node-link JSON this returns.
 *
 * - Every subject, and every resource a statement points at, is a node: `id` its IRI (`_:name` for
 *   a blank node), `label` its `rdfs:label` (or `skos:prefLabel`, `dc:title`, `foaf:name`, else the
 *   IRI's last segment), `type` the last segment of its first `rdf:type`.
 * - A statement whose object is a literal is a field of its subject, named for the predicate's last
 *   segment; a repeated one is a list.
 * - A statement whose object is a resource is a link, `relation` named for the predicate.
 * - `rdf:parseType="Collection"` links the subject to each item directly, not through an
 *   `rdf:first` / `rdf:rest` chain, which would only clutter a picture of the graph.
 *
 * The XML is read by a small scanner here, not `DOMParser`: an import parses files on a Worker,
 * which has none. It reads what RDF/XML files use: namespaces, `xml:base`, `xml:lang`, CDATA,
 * comments, and the entities a DOCTYPE declares (`&owl;`), which OWL files lean on.
 */

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XML = "http://www.w3.org/XML/1998/namespace";
const RDF_TYPE = `${RDF}type`;

const LABEL_PREDICATES = [
  "http://www.w3.org/2000/01/rdf-schema#label",
  "http://www.w3.org/2004/02/skos/core#prefLabel",
  "http://purl.org/dc/terms/title",
  "http://purl.org/dc/elements/1.1/title",
  "http://xmlns.com/foaf/0.1/name",
  "http://schema.org/name",
  "https://schema.org/name",
];

/** A file that is not RDF/XML, or is broken. `message` is ready to show to people. */
export class RdfParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RdfParseError";
  }
}

export type RdfResource = { kind: "iri"; value: string } | { kind: "blank"; value: string };
export type RdfTerm = RdfResource | { kind: "literal"; value: string; lang?: string; datatype?: string };

export interface RdfTriple {
  subject: RdfResource;
  predicate: string;
  object: RdfTerm;
}

/** Whether a file name is one this reader takes. */
export const isRdfXmlFileName = (name: string): boolean => /\.(rdf|owl)$/i.test(name.trim());

// ---------------------------------------------------------------------------------------------
// XML

interface XmlElement {
  /** Namespace IRI + local name. */
  name: string;
  /** Attributes by namespace IRI + local name; xmlns declarations left out. */
  attrs: Map<string, string>;
  children: (XmlElement | string)[];
  base: string;
  lang: string;
}

const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const decode = (text: string, entities: ReadonlyMap<string, string>): string =>
  text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z_][\w.-]*);/g, (whole, ref: string) => {
    if (ref.startsWith("#x")) return String.fromCodePoint(parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(parseInt(ref.slice(1), 10));
    return XML_ENTITIES[ref] ?? entities.get(ref) ?? whole;
  });

/** The entities a DOCTYPE's internal subset declares (`<!ENTITY owl "http://…#">`). */
const declaredEntities = (doctype: string): Map<string, string> => {
  const entities = new Map<string, string>();
  for (const match of doctype.matchAll(/<!ENTITY\s+([A-Za-z_][\w.-]*)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) {
    entities.set(match[1], match[2] ?? match[3] ?? "");
  }
  // An entity's value may name an entity declared before it.
  for (const [name, value] of entities) entities.set(name, decode(value, entities));
  return entities;
};

/** Resolve `reference` against `base`; as written when there is no usable base. */
const resolveIri = (reference: string, base: string): string => {
  if (/^[A-Za-z][\w+.-]*:/.test(reference)) return reference;
  if (!base) return reference;
  try {
    return new URL(reference, base).href;
  } catch {
    return reference;
  }
};

interface OpenTag {
  qname: string;
  attrs: [string, string][];
  selfClosing: boolean;
}

const readTag = (body: string, entities: ReadonlyMap<string, string>): OpenTag => {
  const selfClosing = body.endsWith("/");
  const inner = selfClosing ? body.slice(0, -1) : body;
  const qname = /^[^\s/>]+/.exec(inner)?.[0] ?? "";
  const attrs: [string, string][] = [];
  for (const match of inner.slice(qname.length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs.push([match[1], decode(match[2] ?? match[3] ?? "", entities)]);
  }
  return { qname, attrs, selfClosing };
};

/** The index of the `>` that ends a tag opened at `from`, skipping any inside quotes. */
const tagEnd = (text: string, from: number): number => {
  let quote: string | null = null;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at;
  }
  return -1;
};

interface Scope {
  namespaces: Map<string, string>;
  base: string;
  lang: string;
}

const parseXml = (source: string, documentBase: string): XmlElement => {
  const text = source.replace(/^\uFEFF/, "");
  let entities = new Map<string, string>();
  const stack: { element: XmlElement; scope: Scope; qname: string }[] = [];
  let root: XmlElement | null = null;
  let at = 0;

  const pushText = (raw: string) => {
    const top = stack[stack.length - 1];
    if (top && raw) top.element.children.push(raw);
  };

  while (at < text.length) {
    const lt = text.indexOf("<", at);
    if (lt < 0) {
      pushText(decode(text.slice(at), entities));
      break;
    }
    if (lt > at) pushText(decode(text.slice(at, lt), entities));

    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) throw new RdfParseError("A comment in the file is never closed.");
      at = end + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end < 0) throw new RdfParseError("A CDATA section in the file is never closed.");
      pushText(text.slice(lt + 9, end));
      at = end + 3;
    } else if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      if (end < 0) throw new RdfParseError("The file's XML declaration is never closed.");
      at = end + 2;
    } else if (text.startsWith("<!DOCTYPE", lt)) {
      const subsetEnd = text.indexOf("]>", lt);
      const plainEnd = text.indexOf(">", lt);
      const openBracket = text.indexOf("[", lt);
      const end = openBracket >= 0 && openBracket < plainEnd && subsetEnd >= 0 ? subsetEnd + 2 : plainEnd + 1;
      if (end <= 0) throw new RdfParseError("The file's DOCTYPE is never closed.");
      entities = declaredEntities(text.slice(lt, end));
      at = end;
    } else if (text.startsWith("</", lt)) {
      const end = text.indexOf(">", lt);
      if (end < 0) throw new RdfParseError("The file ends inside a closing tag.");
      const qname = text.slice(lt + 2, end).trim();
      const top = stack.pop();
      if (!top || top.qname !== qname) {
        throw new RdfParseError(`The file's XML is broken: </${qname}> closes ${top ? `<${top.qname}>` : "nothing"}.`);
      }
      at = end + 1;
    } else {
      const end = tagEnd(text, lt + 1);
      if (end < 0) throw new RdfParseError("The file ends inside a tag.");
      const tag = readTag(text.slice(lt + 1, end).trim(), entities);
      const parent = stack[stack.length - 1]?.scope ?? { namespaces: new Map([["xml", XML]]), base: documentBase, lang: "" };
      const namespaces = new Map(parent.namespaces);
      for (const [name, value] of tag.attrs) {
        if (name === "xmlns") namespaces.set("", value);
        else if (name.startsWith("xmlns:")) namespaces.set(name.slice(6), value);
      }
      const expand = (qname: string, isAttribute: boolean): string => {
        const colon = qname.indexOf(":");
        if (colon < 0) {
          // Unprefixed `about`, `resource`, … on RDF's own attributes: an older form, still met.
          if (isAttribute) return RDF_ATTRIBUTES.has(qname) ? RDF + qname : qname;
          return (namespaces.get("") ?? "") + qname;
        }
        const prefix = qname.slice(0, colon);
        const uri = namespaces.get(prefix);
        if (uri === undefined) throw new RdfParseError(`The file uses the prefix "${prefix}:" without declaring it.`);
        return uri + qname.slice(colon + 1);
      };
      const attrs = new Map<string, string>();
      for (const [name, value] of tag.attrs) {
        if (name === "xmlns" || name.startsWith("xmlns:")) continue;
        attrs.set(expand(name, true), value);
      }
      const baseAttr = attrs.get(`${XML}base`);
      const langAttr = attrs.get(`${XML}lang`);
      const scope: Scope = {
        namespaces,
        base: baseAttr !== undefined ? resolveIri(baseAttr, parent.base) : parent.base,
        lang: langAttr ?? parent.lang,
      };
      const element: XmlElement = { name: expand(tag.qname, false), attrs, children: [], base: scope.base, lang: scope.lang };
      const top = stack[stack.length - 1];
      if (top) top.element.children.push(element);
      else if (root) throw new RdfParseError("The file has more than one root element.");
      else root = element;
      if (!tag.selfClosing) stack.push({ element, scope, qname: tag.qname });
      at = end + 1;
    }
  }
  if (stack.length > 0) throw new RdfParseError(`The file ends before <${stack[stack.length - 1].qname}> is closed.`);
  if (!root) throw new RdfParseError("The file has no XML in it.");
  return root;
};

const RDF_ATTRIBUTES = new Set(["about", "resource", "ID", "nodeID", "datatype", "parseType"]);

// ---------------------------------------------------------------------------------------------
// RDF/XML

const SYNTAX_ATTRIBUTES = new Set(
  ["about", "ID", "nodeID", "resource", "datatype", "parseType", "aboutEach", "aboutEachPrefix", "bagID"].map((name) => RDF + name),
);

const isSyntaxAttribute = (name: string): boolean => SYNTAX_ATTRIBUTES.has(name) || name.startsWith(XML);

const elementsOf = (element: XmlElement): XmlElement[] =>
  element.children.filter((child): child is XmlElement => typeof child !== "string");

const textOf = (element: XmlElement): string =>
  element.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

/**
 * The statements an RDF/XML text makes. `baseIri`: where the file came from, for relative IRIs
 * when it declares no `xml:base`. Throws {@link RdfParseError}.
 */
export const parseRdfXml = (text: string, baseIri = ""): RdfTriple[] => {
  const root = parseXml(text, baseIri);
  const triples: RdfTriple[] = [];
  let blanks = 0;
  const freshBlank = (): RdfResource => ({ kind: "blank", value: `b${(blanks += 1)}` });
  const named = (id: string, element: XmlElement): RdfResource => ({ kind: "iri", value: `${element.base}#${id}` });

  const nodeElement = (element: XmlElement): RdfResource => {
    const about = element.attrs.get(`${RDF}about`);
    const id = element.attrs.get(`${RDF}ID`);
    const nodeId = element.attrs.get(`${RDF}nodeID`);
    const subject: RdfResource =
      about !== undefined
        ? { kind: "iri", value: resolveIri(about, element.base) }
        : id !== undefined
          ? named(id, element)
          : nodeId !== undefined
            ? { kind: "blank", value: nodeId }
            : freshBlank();
    if (element.name !== `${RDF}Description`) triples.push({ subject, predicate: RDF_TYPE, object: { kind: "iri", value: element.name } });
    for (const [name, value] of element.attrs) {
      if (isSyntaxAttribute(name)) continue;
      triples.push({
        subject,
        predicate: name,
        object: name === RDF_TYPE ? { kind: "iri", value: resolveIri(value, element.base) } : literal(value, element.lang),
      });
    }
    let item = 0;
    for (const child of elementsOf(element)) {
      const predicate = child.name === `${RDF}li` ? `${RDF}_${(item += 1)}` : child.name;
      propertyElement(child, subject, predicate);
    }
    return subject;
  };

  const literal = (value: string, lang: string, datatype?: string): RdfTerm => ({
    kind: "literal",
    value,
    ...(datatype ? { datatype } : lang ? { lang } : {}),
  });

  const propertyElement = (element: XmlElement, subject: RdfResource, predicate: string): void => {
    const parseType = element.attrs.get(`${RDF}parseType`);
    const children = elementsOf(element);
    if (parseType === "Resource") {
      const object = freshBlank();
      triples.push({ subject, predicate, object });
      for (const child of children) propertyElement(child, object, child.name);
      return;
    }
    if (parseType === "Collection") {
      for (const child of children) triples.push({ subject, predicate, object: nodeElement(child) });
      return;
    }
    if (parseType === "Literal") {
      triples.push({ subject, predicate, object: literal(textOf(element).trim(), "", `${RDF}XMLLiteral`) });
      return;
    }
    if (children.length > 0) {
      triples.push({ subject, predicate, object: nodeElement(children[0]) });
      return;
    }
    const resource = element.attrs.get(`${RDF}resource`);
    const nodeId = element.attrs.get(`${RDF}nodeID`);
    const properties = [...element.attrs].filter(([name]) => !isSyntaxAttribute(name));
    if (resource !== undefined || nodeId !== undefined || properties.length > 0) {
      const object: RdfResource =
        resource !== undefined
          ? { kind: "iri", value: resolveIri(resource, element.base) }
          : nodeId !== undefined
            ? { kind: "blank", value: nodeId }
            : freshBlank();
      triples.push({ subject, predicate, object });
      for (const [name, value] of properties) {
        triples.push({
          subject: object,
          predicate: name,
          object: name === RDF_TYPE ? { kind: "iri", value: resolveIri(value, element.base) } : literal(value, element.lang),
        });
      }
      return;
    }
    const datatype = element.attrs.get(`${RDF}datatype`);
    triples.push({ subject, predicate, object: literal(textOf(element), element.lang, datatype && resolveIri(datatype, element.base)) });
  };

  if (root.name === `${RDF}RDF`) for (const child of elementsOf(root)) nodeElement(child);
  else nodeElement(root);
  return triples;
};

// ---------------------------------------------------------------------------------------------
// Graph

/** The last segment of an IRI: after its last `#`, `/` or `:`. */
export const iriLocalName = (iri: string): string => {
  const trimmed = iri.replace(/[#/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("#"), trimmed.lastIndexOf("/"), trimmed.lastIndexOf(":"));
  const local = cut >= 0 ? trimmed.slice(cut + 1) : trimmed;
  try {
    return decodeURIComponent(local) || iri;
  } catch {
    return local || iri;
  }
};

/** Field names the node-link reader gives a meaning; a predicate with one of these names is kept apart. */
const RESERVED_FIELDS = new Set(["id", "label", "type", "source", "target", "relation", "key"]);

export interface RdfNodeLinkGraph {
  directed: true;
  nodes: Record<string, unknown>[];
  links: { source: string; target: string; relation: string }[];
}

const keyOf = (resource: RdfResource): string => (resource.kind === "iri" ? resource.value : `_:${resource.value}`);

/** RDF statements as a node-link graph, read as this module's header says. */
export const rdfTriplesToNodeLink = (triples: readonly RdfTriple[]): RdfNodeLinkGraph => {
  const nodes = new Map<string, Record<string, unknown>>();
  const labels = new Map<string, { rank: number; value: string; english: boolean }>();
  const links: RdfNodeLinkGraph["links"] = [];
  const nodeOf = (resource: RdfResource): Record<string, unknown> => {
    const id = keyOf(resource);
    let node = nodes.get(id);
    if (!node) {
      node = { id };
      nodes.set(id, node);
    }
    return node;
  };

  for (const { subject, predicate, object } of triples) {
    const node = nodeOf(subject);
    if (predicate === RDF_TYPE && object.kind !== "literal") {
      const kind = iriLocalName(object.value);
      if (node.type === undefined) node.type = kind;
      else if (node.type !== kind) node.types = [...((node.types as string[] | undefined) ?? [node.type as string]), kind];
      continue;
    }
    if (object.kind !== "literal") {
      nodeOf(object);
      links.push({ source: keyOf(subject), target: keyOf(object), relation: iriLocalName(predicate) });
      continue;
    }
    const rank = LABEL_PREDICATES.indexOf(predicate);
    if (rank >= 0) {
      // The first label of the best-ranked predicate; within one predicate, an English one over others.
      const id = keyOf(subject);
      const current = labels.get(id);
      const english = object.lang === undefined || object.lang.startsWith("en");
      if (!current || rank < current.rank || (rank === current.rank && english && !current.english)) {
        labels.set(id, { rank, value: object.value.trim(), english });
      }
    }
    const local = iriLocalName(predicate);
    const field = RESERVED_FIELDS.has(local) ? `${local}_value` : local;
    const existing = node[field];
    node[field] = existing === undefined ? object.value : Array.isArray(existing) ? [...(existing as unknown[]), object.value] : [existing, object.value];
  }

  for (const [id, node] of nodes) {
    const label = labels.get(id)?.value;
    node.label = label || (id.startsWith("_:") ? `${(node.type as string | undefined) ?? "Blank node"} ${id.slice(2)}` : iriLocalName(id));
  }
  return { directed: true, nodes: [...nodes.values()], links };
};

/** An RDF/XML file's text as a node-link graph. Throws {@link RdfParseError}. */
export const readRdfXml = (text: string, baseIri = ""): RdfNodeLinkGraph => {
  const triples = parseRdfXml(text, baseIri);
  if (triples.length === 0) throw new RdfParseError("The file holds no RDF statements.");
  return rdfTriplesToNodeLink(triples);
};
