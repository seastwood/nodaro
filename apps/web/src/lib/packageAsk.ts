import { Store } from './store'
import type { ReadPackage } from './packages'

/** The package window (components/PackageDialog.tsx): making one of a folder, or asking before one is imported. This part loads when the app starts. */
export type PackageAsk = { kind: 'make'; folderId: string } | { kind: 'import'; pack: ReadPackage; into: string | null; answer: (yes: boolean) => void }
export const packageAsk = new Store<{ ask: PackageAsk | null }>({ ask: null })

export const makePackageOf = (folderId: string) => packageAsk.set({ ask: { kind: 'make', folderId } })

/** Shows what's in a package and asks whether to import it. */
export const askToImport = (pack: ReadPackage, into: string | null) =>
  new Promise<boolean>((resolve) => {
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
