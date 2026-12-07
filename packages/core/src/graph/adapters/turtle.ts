/**
 * Turtle (`.ttl`) read into the same statements as the RDF/XML reader, so a dropped Turtle file
 * becomes a node-link graph, and then a Mapping and a Blueprint, the same way (`rdfXml.ts`).
 *
 * Reads the whole Turtle 1.1 grammar: `@prefix` / `@base` and SPARQL-style `PREFIX` / `BASE`,
 * `a` for `rdf:type`, `;` and `,` lists, blank nodes (`[ … ]`, `_:name`), collections `( … )`,
 * literals with a language or a datatype, numbers and booleans, long strings, escapes, comments.
 *
 * A collection that is a statement's object links the subject to each item directly, as the
 * RDF/XML reader does with `rdf:parseType="Collection"`, not through an `rdf:first` / `rdf:rest`
 * chain. One anywhere else (a subject, an item of another collection) is a blank node whose items
 * are `rdf:_1`, `rdf:_2`…, the shape an `rdf:Seq` takes.
 */

import {
  RdfParseError,
  rdfTriplesToNodeLink,
  type RdfNodeLinkGraph,
  type RdfResource,
  type RdfTerm,
  type RdfTriple,
} from "./rdfXml";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

/** Whether a file name is one this reader takes. */
export const isTurtleFileName = (name: string): boolean => /\.ttl$/i.test(name.trim());

/** Resolve `reference` against `base`; as written when there is no usable base. Same rule as `rdfXml.ts`. */
const resolveIri = (reference: string, base: string): string => {
  if (/^[A-Za-z][\w+.-]*:/.test(reference)) return reference;
  if (!base) return reference;
  try {
    return new URL(reference, base).href;
  } catch {
    return reference;
  }
};

// PN_CHARS_BASE and friends from the grammar, as Unicode classes.
const NAME_START = /[A-Za-zÀ-ÖØ-öø-˿Ͱ-ͽͿ-῿‌-‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\u{10000}-\u{EFFFF}]/u;
// The grammar allows combining marks (U+0300-036F) in a name, so the class holds them on purpose.
// eslint-disable-next-line no-misleading-character-class
const NAME_CHAR = /[-0-9_·̀-ͯ‿-⁀A-Za-zÀ-ÖØ-öø-˿Ͱ-ͽͿ-῿‌-‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\u{10000}-\u{EFFFF}]/u;
const LOCAL_ESCAPABLE = "_~.-!$&'()*+,;=/?#@%";

const STRING_ESCAPES: Record<string, string> = { t: "\t", b: "\b", n: "\n", r: "\r", f: "\f", '"': '"', "'": "'", "\\": "\\" };

const DOUBLE = /[+-]?(?:\d+\.\d*[eE][+-]?\d+|\.\d+[eE][+-]?\d+|\d+[eE][+-]?\d+)/y;
const DECIMAL = /[+-]?\d*\.\d+/y;
const INTEGER = /[+-]?\d+/y;

/**
 * The statements a Turtle text makes. `baseIri`: where the file came from, for relative IRIs when
 * it declares no base. Throws {@link RdfParseError}, its message naming the line.
 */
export const parseTurtle = (text: string, baseIri = ""): RdfTriple[] => {
  const triples: RdfTriple[] = [];
  const prefixes = new Map<string, string>();
  let base = baseIri;
  let at = 0;

  // A fresh blank node never takes a name the file gives one (`_:b1`).
  const named = new Set([...text.matchAll(/_:([^\s.;,()[\]<>"'#]+)/g)].map((match) => match[1]!));
  let blanks = 0;
  const freshBlank = (): RdfResource => {
    let value: string;
    do value = `b${(blanks += 1)}`;
    while (named.has(value));
    return { kind: "blank", value };
  };

  const fail = (message: string, where = at): never => {
    let line = 1;
    for (let index = 0; index < where && index < text.length; index += 1) if (text[index] === "\n") line += 1;
    throw new RdfParseError(`Line ${line}: ${message}`);
  };

  /** Skips white space and comments. */
  const space = (): void => {
    while (at < text.length) {
      const char = text[at]!;
      if (char === "#") {
        while (at < text.length && text[at] !== "\n" && text[at] !== "\r") at += 1;
      } else if (char === " " || char === "\t" || char === "\n" || char === "\r") at += 1;
      else return;
    }
  };

  const peek = (): string => text[at] ?? "";
  const shown = (): string => (at >= text.length ? "the end of the file" : `"${text.slice(at, at + 12).split(/\s/)[0] || text[at]}"`);

  const expect = (char: string, what: string): void => {
    space();
    if (text[at] !== char) fail(`expected "${char}" ${what}, found ${shown()}.`);
    at += 1;
  };

  /** A `\uXXXX` / `\UXXXXXXXX` escape whose backslash is at `at`. */
  const codePoint = (): string => {
    const size = text[at + 1] === "u" ? 4 : 8;
    const hex = text.slice(at + 2, at + 2 + size);
    if (!new RegExp(`^[0-9A-Fa-f]{${size}}$`).test(hex)) fail(`a \\${text[at + 1]} escape needs ${size} hex digits.`);
    at += 2 + size;
    const value = Number.parseInt(hex, 16);
    if (value > 0x10ffff) fail(`\\U${hex} is not a character.`);
    return String.fromCodePoint(value);
  };

  /** `<…>`, resolved against the base. */
  const iriRef = (): string => {
    const start = at;
    at += 1;
    let value = "";
    while (text[at] !== ">") {
      const char = text[at];
      if (char === undefined) fail("an IRI is never closed with \">\".", start);
      if (char === "\\") {
        if (text[at + 1] !== "u" && text[at + 1] !== "U") fail("only \\u and \\U escapes are allowed in an IRI.");
        value += codePoint();
        continue;
      }
      if (/[\s<"{}|^`]/.test(char!)) fail(`an IRI can't hold ${JSON.stringify(char)}.`);
      value += char;
      at += 1;
    }
    at += 1;
    return resolveIri(value, base);
  };

  /**
   * A name: a first character `first` takes, then NAME_CHARs and dots, never ending on a dot (that
   * dot ends the statement). `%XX` and `\x` escapes too when `local` (a prefixed name's local part).
   */
  const name = (first: (char: string) => boolean, local = false): string => {
    let value = "";
    let kept = { at, length: 0 };
    while (at < text.length) {
      const char = String.fromCodePoint(text.codePointAt(at)!);
      if (local && char === "%") {
        if (!/^[0-9A-Fa-f]{2}$/.test(text.slice(at + 1, at + 3))) fail("a % in a name needs two hex digits after it.");
        value += text.slice(at, at + 3);
        at += 3;
      } else if (local && char === "\\") {
        const escaped = text[at + 1] ?? "";
        if (!escaped || !LOCAL_ESCAPABLE.includes(escaped)) fail(`"\\${escaped}" is not an escape a name allows.`);
        value += escaped;
        at += 2;
      } else if (value === "" ? first(char) : NAME_CHAR.test(char) || char === "." || (local && char === ":")) {
        value += char;
        at += char.length;
        if (char === ".") continue;
      } else break;
      kept = { at, length: value.length };
    }
    at = kept.at;
    return value.slice(0, kept.length);
  };

  /** `prefix:local` (either may be empty), or `undefined` when there is no `:`. */
  const prefixedName = (): string | undefined => {
    const start = at;
    const prefix = name((char) => NAME_START.test(char));
    if (text[at] !== ":") {
      at = start;
      return undefined;
    }
    at += 1;
    const namespace = prefixes.get(prefix);
    if (namespace === undefined) fail(`the prefix "${prefix}:" is used but never declared.`, start);
    return namespace + name((char) => NAME_START.test(char) || /[_:0-9]/.test(char), true);
  };

  const iri = (): string | undefined => {
    if (peek() === "<") return iriRef();
    return prefixedName();
  };

  const blankLabel = (): RdfResource => {
    at += 2;
    const label = name((char) => NAME_START.test(char) || /[_0-9]/.test(char));
    if (!label) fail("a blank node name is empty after \"_:\".");
    return { kind: "blank", value: label };
  };

  const quoted = (): string => {
    const quote = text[at]!;
    const long = text.startsWith(quote.repeat(3), at);
    const start = at;
    at += long ? 3 : 1;
    let value = "";
    for (;;) {
      const char = text[at];
      if (char === undefined) fail("a string is never closed.", start);
      if (long ? text.startsWith(quote.repeat(3), at) : char === quote) {
        // `""""` closes on the last three quotes.
        if (long) while (text[at + 3] === quote) value += text[(at += 1) - 1];
        at += long ? 3 : 1;
        return value;
      }
      if (!long && (char === "\n" || char === "\r")) fail('a string in "…" can\'t span lines; use """…""".', start);
      if (char === "\\") {
        const next = text[at + 1] ?? "";
        if (next === "u" || next === "U") value += codePoint();
        else if (next in STRING_ESCAPES) {
          value += STRING_ESCAPES[next];
          at += 2;
        } else fail(`"\\${next}" is not a string escape.`);
        continue;
      }
      value += char;
      at += 1;
    }
  };

  const literalOrUndefined = (): RdfTerm | undefined => {
    const char = peek();
    if (char === '"' || char === "'") {
      const value = quoted();
      if (text[at] === "@") {
        at += 1;
        const lang = /[A-Za-z]+(?:-[A-Za-z0-9]+)*/y;
        lang.lastIndex = at;
        const match = lang.exec(text);
        if (!match) fail("a language tag is empty after \"@\".");
        at += match![0].length;
        return { kind: "literal", value, lang: match![0] };
      }
      if (text.startsWith("^^", at)) {
        at += 2;
        const datatype = iri();
        if (datatype === undefined) fail(`expected a datatype after "^^", found ${shown()}.`);
        return { kind: "literal", value, datatype };
      }
      return { kind: "literal", value };
    }
    for (const [pattern, type] of [
      [DOUBLE, "double"],
      [DECIMAL, "decimal"],
      [INTEGER, "integer"],
    ] as const) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match) {
        at += match[0].length;
        return { kind: "literal", value: match[0], datatype: `${XSD}${type}` };
      }
    }
    for (const value of ["true", "false"]) {
      if (text.startsWith(value, at) && !NAME_CHAR.test(text[at + value.length] ?? "") && text[at + value.length] !== ":") {
        at += value.length;
        return { kind: "literal", value, datatype: `${XSD}boolean` };
      }
    }
    return undefined;
  };

  /** `( … )` anywhere but a statement's object: a blank node holding its items as `rdf:_n`. */
  const collectionNode = (): RdfResource => {
    const node = freshBlank();
    collectionItems((item, index) => triples.push({ subject: node, predicate: `${RDF}_${index}`, object: item }));
    return node;
  };

  const collectionItems = (each: (item: RdfTerm, index: number) => void): void => {
    at += 1;
    let index = 0;
    for (;;) {
      space();
      if (peek() === ")") {
        at += 1;
        return;
      }
      if (at >= text.length) fail('a collection "(" is never closed with ")".');
      each(term("an item of a collection"), (index += 1));
    }
  };

  /** `[ … ]`: a fresh blank node, and what the brackets say about it. */
  const blankNodePropertyList = (): RdfResource => {
    at += 1;
    const node = freshBlank();
    space();
    if (peek() !== "]") predicateObjectList(node);
    expect("]", "to close a blank node");
    return node;
  };

  /** A subject, an object or a collection item. */
  const term = (role: string): RdfTerm => {
    space();
    const char = peek();
    if (char === "[") return blankNodePropertyList();
    if (char === "(") return collectionNode();
    if (char === "_" && text[at + 1] === ":") return blankLabel();
    const literal = literalOrUndefined();
    if (literal) return literal;
    const value = iri();
    if (value === undefined) fail(`expected ${role}, found ${shown()}.`);
    return { kind: "iri", value: value! };
  };

  const object = (subject: RdfResource, predicate: string): void => {
    space();
    if (peek() === "(") {
      collectionItems((item) => triples.push({ subject, predicate, object: item }));
      return;
    }
    triples.push({ subject, predicate, object: term("an object") });
  };

  const verb = (): string | undefined => {
    space();
    if (text[at] === "a" && !NAME_CHAR.test(text[at + 1] ?? "") && text[at + 1] !== ":" && text[at + 1] !== ".") {
      at += 1;
      return `${RDF}type`;
    }
    return iri();
  };

  const predicateObjectList = (subject: RdfResource): void => {
    for (;;) {
      const predicate = verb();
      if (predicate === undefined) fail(`expected a predicate, found ${shown()}.`);
      object(subject, predicate!);
      space();
      while (peek() === ",") {
        at += 1;
        object(subject, predicate!);
        space();
      }
      if (peek() !== ";") return;
      // `;` may repeat, and may close the list.
      while (peek() === ";") {
        at += 1;
        space();
      }
      if (peek() === "." || peek() === "]" || at >= text.length) return;
    }
  };

  /** `@prefix` / `@base` (ended by "."), `PREFIX` / `BASE` (not), or `undefined` when none is here. */
  const directive = (): boolean => {
    const keyword = /(@prefix|@base|prefix|base)(?=[\s<]|$)/iy;
    keyword.lastIndex = at;
    const match = keyword.exec(text);
    if (!match) return false;
    const word = match[1]!;
    const sparql = !word.startsWith("@");
    if (!sparql && word !== word.toLowerCase()) return false;
    const start = at;
    at += word.length;
    space();
    if (word.toLowerCase().endsWith("prefix")) {
      const prefix = name((char) => NAME_START.test(char));
      if (text[at] !== ":") fail(`expected a prefix name and ":" after ${word}, found ${shown()}.`, start);
      at += 1;
      space();
      if (peek() !== "<") fail(`expected the prefix's IRI in <…>, found ${shown()}.`);
      prefixes.set(prefix, iriRef());
    } else {
      if (peek() !== "<") fail(`expected the base IRI in <…>, found ${shown()}.`);
      base = iriRef();
    }
    if (!sparql) expect(".", `to end ${word}`);
    return true;
  };

  for (;;) {
    space();
    if (at >= text.length) break;
    if (directive()) continue;
    const char = peek();
    if (char === "[") {
      const subject = blankNodePropertyList();
      space();
      if (peek() !== ".") predicateObjectList(subject);
    } else {
      let subject: RdfResource;
      if (char === "(") subject = collectionNode();
      else if (char === "_" && text[at + 1] === ":") subject = blankLabel();
      else {
        const value = iri();
        if (value === undefined) fail(`expected a subject, found ${shown()}.`);
        subject = { kind: "iri", value: value! };
      }
      predicateObjectList(subject);
    }
    expect(".", "to end the statement");
  }
  return triples;
};

/** A Turtle file's text as a node-link graph. Throws {@link RdfParseError}. */
export const readTurtle = (text: string, baseIri = ""): RdfNodeLinkGraph => {
  const triples = parseTurtle(text, baseIri);
  if (triples.length === 0) throw new RdfParseError("The file holds no RDF statements.");
  return rdfTriplesToNodeLink(triples);
};
