import { Store } from './store'
import type { ReadPackage } from './packages'

/** The package window (components/PackageDialog.tsx): making one of a folder, or asking before one is imported. This part loads when the app starts. */
export type PackageAsk = { kind: 'make'; folderId: string } | { kind: 'import'; pack: ReadPackage; into: string | null; answer: (yes: ImportAnswer) => void }
/** true: as a new folder; a folder's id: into that one, made from an older version of it */
export type ImportAnswer = boolean | string
export const packageAsk = new Store<{ ask: PackageAsk | null }>({ ask: null })

export const makePackageOf = (folderId: string) => packageAsk.set({ ask: { kind: 'make', folderId } })

/** Shows what's in a package and asks whether to import it, or update a folder with it. */
export const askToImport = (pack: ReadPackage, into: string | null) =>
  new Promise<ImportAnswer>((resolve) => {
    packageAsk.set({
      ask: {
        kind: 'import',
        pack,
        into,
        answer: (yes) => {
          packageAsk.set({ ask: null })
          resolve(yes)
        },
      },
    })
  })
