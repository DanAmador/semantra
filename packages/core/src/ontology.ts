import { z } from "zod";

// Language-tagged literal (e.g. labels/comments), matches TrustGraph format.
// lang is optional but recommended, defaults to "en" in workflow.
export const LangStringSchema = z.object({
    value: z.string(),
    lang: z.string().optional(),
});
export type LangString = z.infer<typeof LangStringSchema>;

export const OntologyMetadataSchema = z.object({
    name: z.string(),
    description: z.string().optional(),
    version: z.string().optional(),
    created: z.string().optional(),
    modified: z.string().optional(),
    creator: z.string().optional(),
    namespace: z.string(),
    namespaces: z.record(z.string(), z.string()),
});
export type OntologyMetadata = z.infer<typeof OntologyMetadataSchema>;

export interface OntologyDatatypeProperty {
    id?: string;
    uri: string;
    type: "owl:DatatypeProperty";
    "rdfs:label"?: LangString[];
    "rdfs:domain"?: string;
    "rdfs:range"?: string;
    "rdfs:comment"?: LangString[];
};

const OntologyDatatypePropertySchema = z.lazy(() =>
    z.object({
        id: z.string().optional(),
        uri: z.string(),
        type: z.literal("owl:DatatypeProperty"),
        "rdfs:label": z.array(LangStringSchema).optional(),
        "rdfs:domain": z.string().optional(),
        "rdfs:range": z.string().optional(),
        "rdfs:comment": z.array(LangStringSchema).optional(),
    })
) satisfies z.ZodType<OntologyDatatypeProperty>;

export interface OntologyClass {
    id?: string;
    uri: string;
    type: "owl:Class";
    "rdfs:label"?: LangString[];
    "rdfs:subClassOf"?: string;
    "rdfs:comment"?: LangString[];
    datatypeProperties?: OntologyDatatypeProperty[];
};

const OntologyClassSchema = z.lazy(() =>
    z.object({
        id: z.string().optional(),
        uri: z.string(),
        type: z.literal("owl:Class"),
        "rdfs:label": z.array(LangStringSchema).optional(),
        "rdfs:subClassOf": z.string().optional(),
        "rdfs:comment": z.array(LangStringSchema).optional(),
        datatypeProperties: z.array(OntologyDatatypePropertySchema).optional(),
    })
) satisfies z.ZodType<OntologyClass>;

export interface OntologyObjectProperty {
    id?: string;
    uri: string;
    type: "owl:ObjectProperty";
    "rdfs:label"?: LangString[];
    "rdfs:domain"?: string;
    "rdfs:range"?: string;
    "rdfs:comment"?: LangString[];
};

const OntologyObjectPropertySchema = z.lazy(() =>
    z.object({
        id: z.string().optional(),
        uri: z.string(),
        type: z.literal("owl:ObjectProperty"),
        "rdfs:label": z.array(LangStringSchema).optional(),
        "rdfs:domain": z.string().optional(),
        "rdfs:range": z.string().optional(),
        "rdfs:comment": z.array(LangStringSchema).optional(),
    })
) satisfies z.ZodType<OntologyObjectProperty>;

// Ontology schema matching TrustGraph native JSON format.
// See: https://docs.trustgraph.ai/reference/configuration/ontologies#native-json-structure
export const OntologySchema = z.object({
    metadata: OntologyMetadataSchema,
    classes: z.record(z.string(), OntologyClassSchema),
    objectProperties: z.record(z.string(), OntologyObjectPropertySchema),
    datatypeProperties: z.record(z.string(), OntologyDatatypePropertySchema),
});

export type Ontology = z.infer<typeof OntologySchema>;
export interface OntologySlice {
    classes: Record<string, OntologyClass>;
    objectProperties: Record<string, OntologyObjectProperty>;
    datatypeProperties: Record<string, OntologyDatatypeProperty>;
    focusId?: string;
    roots?: string[];
}

export type ObjectProperty = OntologyObjectProperty;
export type DatatypeProperty = OntologyDatatypeProperty;
