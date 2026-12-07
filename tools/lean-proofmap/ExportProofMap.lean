/-
Writes Mathlib's proof map as NDJSON: per module in import order, a `module` line, its
`decl` lines, then its `uses` lines. Modelled on Mathlib's `scripts/export_crossrefs.lean`,
but compiled: it imports only `Lean` and loads Mathlib's `.olean` files at run time, so
Mathlib itself is never compiled. A plain file (not `module`): `importModules` loads every
module at the private level, proof bodies included.

  lake exe exportProofMap <out.ndjson> <link-targets.txt>

`link-targets.txt` lists the names the topic and Wikidata links point at; the few that are
core Lean (`Nat`, `List`, ...) get a `kind:"core"` stub before the first module.
-/
import Lean
open Lean Meta

namespace ProofMap

def docsRoot := "https://leanprover-community.github.io/mathlib4_docs/"

def hasRange (env : Environment) (n : Name) : Bool :=
  (declRangeExt.find? (level := .exported) env n <|> declRangeExt.find? (level := .server) env n).isSome

/-- doc-gen4's `isBlackListed` (DocGen4/Process/DocInfo.lean), so we match the docs site. -/
def skip (env : Environment) (n : Name) : Bool :=
  if env.isProjectionFn n then false
  else if !hasRange env n then true
  else n.isInternal || isAuxRecursor env n || isNoConfusion env n || n.isInternalDetail
    || isRecCore env n || isMatcherCore env n

def kindOf (env : Environment) (n : Name) : ConstantInfo → String
  | .thmInfo _    => if isInstanceCore env n then "instance" else "theorem"
  | .defnInfo d   => if isInstanceCore env n then "instance"
                     else if d.hints.isAbbrev then "abbrev" else "def"
  | .inductInfo _ => if isClass env n then "class"
                     else if isStructure env n then "structure" else "inductive"
  | .ctorInfo _   => "ctor"
  | .axiomInfo _  => "axiom"
  | .opaqueInfo _ => "opaque"
  | _             => "other"

/-- Binder infos of a constant's declared type, outermost first. -/
def binders (env : Environment) (n : Name) : Array BinderInfo := Id.run do
  let some c := env.find? n | return #[]
  let mut t := c.type
  let mut out := #[]
  while true do
    match t with
    | .forallE _ _ b bi => out := out.push bi; t := b
    | _ => break
  return out

/-- Constants in `e`, each with `true` when it occurs in an explicit position somewhere
(not inside an implicit or instance argument). Iterative and DAG-aware: proof terms share
subterms heavily, so each (subterm, mode) is visited once. -/
unsafe def rawUses (env : Environment) (e : Expr) : Std.HashMap Name Bool := Id.run do
  let mut out : Std.HashMap Name Bool := {}
  let mut seenEx : PtrSet Expr := mkPtrSet
  let mut seenIm : PtrSet Expr := mkPtrSet
  let mut todo : Array (Expr × Bool) := #[(e, true)]
  while h : todo.size > 0 do
    let (e, ex) := todo[todo.size - 1]
    todo := todo.pop
    if ex then
      if seenEx.contains e then continue
      seenEx := seenEx.insert e
    else
      if seenIm.contains e then continue
      seenIm := seenIm.insert e
    match e with
    | .const n _ => out := out.insert n (ex || out.getD n false)
    | .app .. =>
      let fn := e.getAppFn
      todo := todo.push (fn, ex)
      let bis := match fn with | .const n _ => binders env n | _ => #[]
      let args := e.getAppArgs
      for i in [0:args.size] do
        todo := todo.push (args[i]!, ex && (bis[i]?.getD .default).isExplicit)
    | .lam _ t b _ | .forallE _ t b _ => todo := (todo.push (t, ex)).push (b, ex)
    | .letE _ t v b _ => todo := ((todo.push (t, ex)).push (v, ex)).push (b, ex)
    | .mdata _ b | .proj _ _ b => todo := todo.push (b, ex)
    | _ => pure ()
  return out

structure State where
  keep   : Std.HashMap Name Bool := {}
  /-- A compiler-made helper's real uses: (all, explicit). -/
  helper : Std.HashMap Name (NameSet × NameSet) := {}

abbrev M := StateT State IO

structure Ctx where
  env       : Environment
  isMathlib : Array Bool   -- by module index

def kept (cx : Ctx) (n : Name) : M Bool := do
  if let some b := (← get).keep[n]? then return b
  let b := match cx.env.getModuleIdxFor? n with
    | some i => cx.isMathlib[i.toNat]! && !skip cx.env n
    | none => false
  modify fun s => { s with keep := s.keep.insert n b }
  return b

mutual
/-- The kept declarations `n` really stands for: itself, or, for a Mathlib helper
(`_proof_1`, `match_1`, `_auxLemma.3`, `mk.injEq`, ...), the ones its body uses;
`Foo.rec`/`Foo.casesOn`/`Foo.noConfusion` stand for `Foo`. Core names stand for nothing. -/
unsafe def resolve (cx : Ctx) (n : Name) : M (NameSet × NameSet) := do
  if ← kept cx n then return ({n}, {n})
  let some i := cx.env.getModuleIdxFor? n | return ({}, {})
  unless cx.isMathlib[i.toNat]! do return ({}, {})
  let env := cx.env
  if isRecCore env n || isAuxRecursor env n || isNoConfusion env n then
    return ← resolve cx n.getPrefix
  if let some r := (← get).helper[n]? then return r
  -- Cycle guard (e.g. `_unsafe_rec`): an empty answer while this one is being worked out.
  modify fun s => { s with helper := s.helper.insert n ({}, {}) }
  let some c := env.find? n | return ({}, {})
  let r ← realUses cx ((c.value? (allowOpaque := true)).getD c.type)
  modify fun s => { s with helper := s.helper.insert n r }
  return r

/-- (all, explicit) kept declarations used by `e`, looking through helpers. -/
unsafe def realUses (cx : Ctx) (e : Expr) : M (NameSet × NameSet) := do
  let mut all : NameSet := {}
  let mut ex : NameSet := {}
  for (n, isEx) in rawUses cx.env e do
    let (a, x) ← resolve cx n
    all := all ++ a
    if isEx then ex := ex ++ x
  return (all, ex)
end

def idsOf (ids : Std.HashMap Name Nat) (self : Nat) (s : NameSet) : Array Nat :=
  s.toArray.filterMap (ids[·]?) |>.filter (· != self) |>.qsort (· < ·)

unsafe def run (env : Environment) (out : System.FilePath) (targets : Array Name) : IO Unit := do
  let names := env.header.moduleNames
  let isMathlib := names.map (`Mathlib).isPrefixOf
  let cx : Ctx := { env, isMathlib }
  let h ← IO.FS.Handle.mk out .write
  let emit (j : Json) : IO Unit := h.putStrLn j.compress
  let mut ids : Std.HashMap Name Nat := {}
  -- Stubs for link targets that are core Lean, so every named topic resolves.
  for n in targets do
    let some c := env.find? n | continue
    let some i := env.getModuleIdxFor? n | continue
    if isMathlib[i.toNat]! || ids.contains n then continue
    let id := ids.size
    ids := ids.insert n id
    emit <| json% {t: "decl", id: $id, name: $(n.toString), kind: "core",
                   leanKind: $(kindOf env n c), module: $(names[i.toNat]!.toString),
                   doc: $(← findSimpleDocString? env n)}
  let mut st : State := {}
  let mut edges := 0
  for i in [0:names.size] do
    unless isMathlib[i]! do continue
    let mod := names[i]!
    let data := env.header.moduleData[i]!
    let modStr := mod.toString
    emit <| json% {t: "module", name: $modStr,
                   folder: $("folder:" ++ mod.getPrefix.toString),
                   imports: $((data.imports.map (·.module.toString)).toList.eraseDups.toArray)}
    let mut pending := #[]
    for n in data.constNames do
      let some c := env.find? n | continue
      -- A generated name can be listed by two modules (e.g. the same auto-named instance);
      -- write it once, from the module the environment says owns it.
      if ids.contains n || env.getModuleIdxFor? n != some i || skip env n then continue
      let id := ids.size
      ids := ids.insert n id
      let url := docsRoot ++ (modStr.replace "." "/") ++ ".html#" ++ n.toString
      emit <| json% {t: "decl", id: $id, name: $(n.toString), kind: $(kindOf env n c),
                     module: $modStr, url: $url, doc: $(← findSimpleDocString? env n)}
      pending := pending.push (id, c)
    -- Uses after the module's decls, so every target id already exists.
    for (id, c) in pending do
      let ((sAll, sEx), st') ← (realUses cx c.type).run st
      let ((pAll, pEx), st'') ← (match c.value? (allowOpaque := true) with
        | some v => realUses cx v
        | none => pure ({}, {})).run st'
      st := st''
      let stmt := idsOf ids id sAll
      let proof := idsOf ids id pAll
      let ex := idsOf ids id (sEx ++ pEx)
      let n := (idsOf ids id (sAll ++ pAll)).size
      if n > 0 then
        edges := edges + n
        emit <| json% {t: "uses", id: $id, stmt: $stmt, proof: $proof, ex: $ex}
  h.flush
  IO.eprintln s!"{ids.size} decls, {edges} use edges -> {out}"

end ProofMap

unsafe def main (args : List String) : IO UInt32 := do
  let [out, targetsFile] := args
    | IO.eprintln "usage: exportProofMap <out.ndjson> <link-targets.txt>"; return 2
  initSearchPath (← findSysroot)
  enableInitializersExecution
  let targets := (← IO.FS.lines targetsFile).filter (!·.isEmpty) |>.map String.toName
  let env ← importModules #[{ module := `Mathlib }] {} (level := .private) (loadExts := true)
    (leakEnv := true)
  -- First check from the research note: proofs must come back, not just statements.
  let some c := env.find? `add_pow | IO.eprintln "add_pow not found"; return 1
  if (c.value? (allowOpaque := true)).isNone then
    IO.eprintln "add_pow has no proof: the import did not load proof bodies"; return 1
  ProofMap.run env out targets
  return 0
