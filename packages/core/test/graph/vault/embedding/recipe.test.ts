// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { EMBED_MODEL, EMBED_RECIPE, recipeId, sameRecipe } from "../../../../src/graph/vault/embedding/recipe";
import { markerFileName, vectorsFileName } from "../../../../src/graph/vault/embedding/vectorIndex";

describe("EMBED_MODEL", () => {
  it("is the recipe's model, revision, dtype and dims, and says nothing of the runtime", () => {
    expect(EMBED_MODEL).toEqual({ model: EMBED_RECIPE.model, revision: EMBED_RECIPE.revision, dtype: EMBED_RECIPE.dtype, dims: EMBED_RECIPE.dims });
    // The app bundle reads this object, and must not carry onnxruntime's name (`check:plugin-app`).
    expect(JSON.stringify(EMBED_MODEL)).not.toMatch(/onnx|runtime|wasm/i);
  });
});

describe("EMBED_RECIPE", () => {
  it("pins the model to a commit, never to main", () => {
    expect(EMBED_RECIPE.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(EMBED_RECIPE.model).toBe("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
    expect(EMBED_RECIPE.dtype).toBe("q8");
    expect(EMBED_RECIPE.dims).toBe(384);
  });

  it("names every version that moves a vector", () => {
    expect(EMBED_RECIPE.runtime).toMatch(/^transformers\.js@\S+\+tokenizers@\S+\+onnxruntime-web@\S+\/asyncify-wasm@[0-9a-f]{12}\/1-thread$/);
  });

  it("has the id every writer of this recipe shares, and so the file name", () => {
    // Changing a value of the recipe changes this on purpose: the old file is not read by the new build.
    expect(recipeId()).toBe("32a96aae");
    expect(vectorsFileName()).toBe("vectors-32a96aae.json");
    expect(markerFileName()).toBe("indexing-32a96aae.json");
  });

  it("moved from text 1 to text 2 when a frontmatter title came to be read as YAML (ticket 053), leaving text 1's file alone", () => {
    expect(recipeId({ ...EMBED_RECIPE, text: 1 })).toBe("0de3479f");
    expect(recipeId({ ...EMBED_RECIPE, text: 2 })).toBe("3aeeddec");
  });

  it("moved to text 3 when a ## Comments section left the embedded text (ticket semantra/agent-cli 255), leaving text 2's file alone", () => {
    expect(EMBED_RECIPE.text).toBe(3);
  });

  it("changes its id with any field", () => {
    for (const change of [{ revision: "0".repeat(40) }, { dtype: "fp32" }, { runtime: "other" }, { chunker: 2 }, { text: 4 }, { dims: 768 }]) {
      expect(recipeId({ ...EMBED_RECIPE, ...change })).not.toBe(recipeId());
    }
  });
});

describe("sameRecipe", () => {
  it("accepts the recipe's own header in any key order and ignores extra fields", () => {
    expect(sameRecipe({ ...EMBED_RECIPE })).toBe(true);
    expect(sameRecipe(Object.fromEntries(Object.entries(EMBED_RECIPE).reverse()))).toBe(true);
    expect(sameRecipe({ ...EMBED_RECIPE, note: "x" })).toBe(true);
  });

  it("refuses a header that differs in one field, or is not an object", () => {
    expect(sameRecipe({ ...EMBED_RECIPE, revision: "main" })).toBe(false);
    expect(sameRecipe({ ...EMBED_RECIPE, runtime: "onnxruntime-node" })).toBe(false);
    expect(sameRecipe(null)).toBe(false);
    expect(sameRecipe("x")).toBe(false);
  });
});
