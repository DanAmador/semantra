# Contributing

Thanks for looking at Semantra.

Bug reports and ideas are welcome as [issues](../../issues). Please say what you did, what you
expected and what happened, and which Obsidian version you use.

Pull requests are closed for now. If you have a fix, describe it in an issue.

## Build it yourself

This repository holds the plugin (`packages/obsidian-plugin`), the app it runs (`packages/web`), the
shared graph code (`packages/core`) and the `semantra` command line (`packages/cli`). You need Node 20
or later.

```sh
pnpm install
pnpm build      # the plugin's release files, in packages/obsidian-plugin/dist/public/
pnpm test
pnpm e2e:obsidian                    # opens a separate Obsidian on a throwaway vault and checks the plugin
pnpm e2e:obsidian --edition=public   # the same, on the store build
pnpm e2e:browser --edition=public    # the same checks without Obsidian, in Chrome with no window
pnpm serve:obsidian --edition=public # the page those checks use, at http://localhost:5180
```

`e2e:browser` runs the plugin's built files on a stand-in for Obsidian (`packages/obsidian-e2e/browser`). Add
`--reloads` for the checks that reload the page on 5,000 notes, which take over 2 GB of memory. It cannot show what Obsidian
itself does, such as its Escape key, its index or its restart, so run `e2e:obsidian` before a release.

The first `e2e:obsidian` downloads Obsidian, about 650 MB, into your system's cache folder. Set
`SEMANTRA_OWNER_VAULT` to your own vault's folder and a run that would touch it is refused.
