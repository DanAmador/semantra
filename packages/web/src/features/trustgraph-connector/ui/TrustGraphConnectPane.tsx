import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { addCollectionToScene } from "../addCollectionToScene";
import { collectionIdFromName, documentKindOf, TRUSTGRAPH_COPY as COPY } from "../trustgraphCopy";

import {
  addDocument,
  fetchCollectionState,
  listCollections,
  saveCollection,
  trustGraphStatus,
  type TrustGraphCollection,
  type TrustGraphCollectionState,
} from "@/entities/query/lib/trustgraphConnector/api";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { ConnectPaneProps } from "@/features/connectors/connectPanes";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { PANE_SUBHEAD } from "@/features/datasets/drawer/PaneFrame";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";

const SAYS = "text-[12.5px] leading-snug text-muted-foreground";
/** How often an open collection asks how extraction is going. */
const POLL_MS = 5000;

const Working = ({ words }: { words: string }) => (
  <p role="status" className={`flex items-center gap-1.5 ${SAYS}`}>
    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
    {words}
  </p>
);

type Reach = { state: "checking" } | { state: "unreachable" } | { state: "reachable"; collections: TrustGraphCollection[] };

/** Makes a collection from a name; its id is the name in lowercase with dashes. */
const NewCollectionForm = ({ taken, onMade }: { taken: ReadonlySet<string>; onMade: (made: TrustGraphCollection) => void }) => {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const id = collectionIdFromName(name);
    if (!id) return setProblem(COPY.nameNeeded);
    if (taken.has(id)) return setProblem(fillMessage(COPY.nameTaken, { name: name.trim() }));
    setBusy(true);
    try {
      onMade(await saveCollection(id, name.trim()));
      setName("");
    } catch (error) {
      toast.error(COPY.makeFailed, { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-1.5" noValidate>
      <div className="flex gap-1.5">
        <Input
          aria-label={COPY.newCollection}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          placeholder={COPY.newCollectionPlaceholder}
          value={name}
          disabled={busy}
          onChange={(event) => {
            setName(event.target.value);
            if (problem) setProblem(null);
          }}
          className="h-9 min-w-0 flex-1 bg-card text-[13px] max-sm:h-10"
        />
        <Button type="submit" size="sm" disabled={busy || name.trim().length === 0} className="max-sm:h-10">
          {COPY.make}
        </Button>
      </div>
      {problem ? (
        <p id={problemId} role="alert" className="text-[12.5px] text-destructive">
          {problem}
        </p>
      ) : null}
    </form>
  );
};

/** One collection opened: its documents, extraction, adding more, and putting it in the Scene. */
const CollectionView = ({ collection }: { collection: TrustGraphCollection }) => {
  const [state, setState] = useState<TrustGraphCollectionState | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const inScene = useSceneDataSourceStore((s) => s.attachedSources.has(collection.id));

  useEffect(() => {
    let live = true;
    const read = () =>
      fetchCollectionState(collection.id)
        .then((next) => live && setState(next))
        .catch(() => live && setState(null));
    void read();
    const timer = window.setInterval(() => void read(), POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [collection.id]);

  const add = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      const kind = documentKindOf(file);
      if (!kind) {
        toast.error(fillMessage(COPY.cannotRead, { name: file.name }));
        continue;
      }
      setAdding(file.name);
      try {
        await addDocument(collection.id, file, kind);
        toast.success(fillMessage(COPY.added, { name: file.name }));
      } catch (error) {
        toast.error(fillMessage(COPY.addFailed, { name: file.name }), {
          description: error instanceof Error ? error.message : undefined,
        });
      }
    }
    setAdding(null);
    if (input.current) input.current.value = "";
  };

  return (
    <div className="flex flex-col gap-2">
      {state ? (
        <p className={SAYS}>
          {fillMessage(COPY.counts, { documents: String(state.documents.length), facts: String(state.facts) })}
        </p>
      ) : null}
      {state?.extracting ? <Working words={COPY.extracting} /> : null}
      {adding ? <Working words={fillMessage(COPY.adding, { name: adding })} /> : null}
      {state && state.documents.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {state.documents.map((doc) => (
            <li key={doc.id} className="truncate text-[12.5px]">
              {doc.title}
            </li>
          ))}
        </ul>
      ) : null}
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown"
        className="sr-only"
        aria-label={COPY.addDocuments}
        onChange={(event) => void add(event.target.files)}
      />
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant="outline" disabled={adding !== null} onClick={() => input.current?.click()}>
          {COPY.addDocuments}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={inScene || !state || state.facts === 0}
          onClick={() => void addCollectionToScene(collection)}
        >
          {inScene ? COPY.inScene : COPY.addToScene}
        </Button>
      </div>
      <p className={SAYS}>{COPY.costSays}</p>
    </div>
  );
};

/**
 * The TrustGraph entry's pane: the local TrustGraph's collections, one opened at a time. A
 * collection becomes a Dataset in the Scene that asks TrustGraph again on every load.
 */
export const TrustGraphConnectPane = (_props: ConnectPaneProps) => {
  const [reach, setReach] = useState<Reach>({ state: "checking" });
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const status = await trustGraphStatus().catch(() => null);
      if (!live) return;
      if (!status?.reachable) return setReach({ state: "unreachable" });
      const collections = await listCollections().catch(() => null);
      if (live) setReach(collections ? { state: "reachable", collections } : { state: "unreachable" });
    })();
    return () => {
      live = false;
    };
  }, []);

  if (reach.state === "checking") return <Working words={COPY.checking} />;
  if (reach.state === "unreachable") return <p className={SAYS}>{COPY.unreachable}</p>;

  const open = reach.collections.find((collection) => collection.id === openId) ?? null;
  return (
    <div className="flex flex-col gap-3">
      {reach.collections.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className={PANE_SUBHEAD}>{COPY.collections}</p>
          <ul className="flex flex-col gap-0.5">
            {reach.collections.map((collection) => (
              <li key={collection.id}>
                <button
                  type="button"
                  aria-expanded={collection.id === openId}
                  onClick={() => setOpenId(collection.id === openId ? null : collection.id)}
                  className="w-full truncate rounded-sm px-1.5 py-1 text-left text-[13px] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {collection.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className={SAYS}>{COPY.noCollections}</p>
      )}
      {open ? <CollectionView key={open.id} collection={open} /> : null}
      <NewCollectionForm
        taken={new Set(reach.collections.map((collection) => collection.id))}
        onMade={(made) => {
          setReach({ state: "reachable", collections: [...reach.collections, made] });
          setOpenId(made.id);
        }}
      />
    </div>
  );
};
