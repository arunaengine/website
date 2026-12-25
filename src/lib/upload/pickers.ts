// The File System Access API (Chromium): one picker for files and one for a
// whole folder. Both hand back handles, so a picked folder is walked into the
// same relative paths <input webkitdirectory> produces.
import { withRelativePath } from './dropEntries'

interface PickedFile {
  kind: 'file'
  name: string
  getFile(): Promise<File>
}

interface PickedDirectory {
  kind: 'directory'
  name: string
  values(): AsyncIterable<PickedFile | PickedDirectory>
}

interface PickerScope {
  showOpenFilePicker?: (options?: { multiple?: boolean }) => Promise<PickedFile[]>
  showDirectoryPicker?: () => Promise<PickedDirectory>
}

function scope(): PickerScope {
  return globalThis as PickerScope
}

/** True where both pickers exist, so one Browse menu can offer files or a folder. */
export function pickersSupported(): boolean {
  const global = scope()
  return typeof global.showOpenFilePicker === 'function' && typeof global.showDirectoryPicker === 'function'
}

export async function pickFiles(skipped?: string[]): Promise<File[]> {
  const open = scope().showOpenFilePicker
  if (!open) return []
  const handles = await open({ multiple: true })
  const out: File[] = []
  for (const handle of handles) {
    try {
      out.push(await handle.getFile())
    } catch {
      skipped?.push(handle.name)
    }
  }
  return out
}

export async function pickFolder(skipped?: string[]): Promise<File[]> {
  const open = scope().showDirectoryPicker
  if (!open) return []
  const directory = await open()
  const out: File[] = []
  await walk(directory, directory.name, out, skipped)
  return out
}

async function walk(directory: PickedDirectory, prefix: string, out: File[], skipped?: string[]) {
  try {
    for await (const entry of directory.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.kind === 'file') {
        try {
          out.push(withRelativePath(await entry.getFile(), path))
        } catch {
          skipped?.push(path)
        }
      } else {
        await walk(entry, path, out, skipped)
      }
    }
  } catch {
    skipped?.push(prefix || directory.name)
  }
}
