import type { TeaRenderer } from './renderer'

export type Shot = { id: string; taken: number; blob: Blob; width: number; height: number; thumbnail?: Blob }
export type Print = Shot & { url: string; preview: string }
// Some WebKit storage modes accept IndexedDB but reject a Blob in a write
// transaction. Binary data stays lossless without a base64 string copy.
type StoredShot = Omit<Shot, 'blob' | 'thumbnail'> & { bytes: ArrayBuffer; type: string; small?: ArrayBuffer }
async function encode({ id, taken, width, height, blob, thumbnail }: Shot): Promise<StoredShot> {
  return {
    id,
    taken,
    width,
    height,
    bytes: await blob.arrayBuffer(),
    type: blob.type,
    small: await thumbnail?.arrayBuffer(),
  }
}
function release(photo: Print) {
  URL.revokeObjectURL(photo.url)
  if (photo.preview !== photo.url) URL.revokeObjectURL(photo.preview)
}

function transaction<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('frames', mode)
    const req = run(tx.objectStore('frames'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = tx.onerror = () => reject(tx.error)
  })
}
/** Local film store. A private window can still take and export photographs
 * when persistent storage is unavailable or full. */
export class PhotoArchive {
  readonly prints = new Map<string, Print>()
  persistent = false
  private database?: IDBDatabase
  constructor(readonly name: string) {}
  async open() {
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(this.name, 1)
        req.onupgradeneeded = () => req.result.createObjectStore('frames', { keyPath: 'id' })
        req.onerror = () => reject(req.error)
        req.onblocked = () => reject(Error('Photo storage is busy'))
        req.onsuccess = () => resolve(req.result)
      })
      db.onversionchange = () => {
        db.close()
        this.persistent = false
        this.database = undefined
      }
      const saved: (Shot | StoredShot)[] = await transaction(db, 'readonly', s => s.getAll())
      this.database = db
      this.persistent = true
      for (const frame of saved) {
        if ('blob' in frame) this.mount(frame)
        else {
          const { bytes, type, small, ...rest } = frame
          this.mount({
            ...rest,
            blob: new Blob([bytes], { type }),
            thumbnail: small ? new Blob([small], { type }) : undefined,
          })
        }
      }
    } catch {
      this.persistent = false
    }
  }
  private mount(shot: Shot) {
    const old = this.prints.get(shot.id)
    if (old) release(old)
    const url = URL.createObjectURL(shot.blob)
    const photo = { ...shot, url, preview: shot.thumbnail ? URL.createObjectURL(shot.thumbnail) : url }
    this.prints.set(photo.id, photo)
    return photo
  }
  /** Retakes can archive the old image and replace the assigned slot in
   * one write transaction. A quota failure leaves both available to export. */
  async put(shot: Shot, archiveAs?: string) {
    const older = this.prints.get(shot.id)
    const previous = older && archiveAs ? { ...older, id: archiveAs } : undefined
    if (previous && this.prints.has(previous.id)) throw Error('The previous photo needs a new id')
    if (this.database)
      try {
        const record = await encode(shot)
        const backup = previous ? await encode(previous) : undefined
        await transaction(this.database, 'readwrite', s => {
          if (backup) s.add(backup)
          return s.put(record)
        })
      } catch {
        this.persistent = false
      }
    if (previous) this.mount(previous)
    return this.mount(shot)
  }
  async remove(id: string) {
    const old = this.prints.get(id)
    if (!old) return
    if (this.database) await transaction(this.database, 'readwrite', s => s.delete(id))
    release(old)
    this.prints.delete(id)
  }
  dispose() {
    this.database?.close()
    for (const photo of this.prints.values()) release(photo)
    this.prints.clear()
  }
}

export function jpeg(canvas: HTMLCanvasElement, quality = 0.91) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(Error('Could not encode photograph'))),
      'image/jpeg',
      quality,
    ),
  )
}
function copyFrame(canvas: HTMLCanvasElement, maxSide = 2560) {
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height))
  const copy = document.createElement('canvas')
  copy.width = Math.max(1, Math.round(canvas.width * scale))
  copy.height = Math.max(1, Math.round(canvas.height * scale))
  const ctx = copy.getContext('2d', { alpha: false })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, copy.width, copy.height)
  return copy
}
/** Pass the renderer to supersample a new exposure. A canvas instead takes
 * an immediate copy of the displayed pixels inside the render tick. */
export async function photograph(
  source: HTMLCanvasElement | Pick<TeaRenderer, 'renderStill'>,
  id: string,
  maxSide?: number,
): Promise<Shot> {
  const taken = Date.now()
  const copy = 'renderStill' in source ? await source.renderStill({ maxSide }) : copyFrame(source, maxSide)
  const blob = await jpeg(copy)
  const width = copy.width,
    height = copy.height
  // Notebook cards can now display a whole roll without decoding each
  // full-resolution photograph into memory.
  const thumb = document.createElement('canvas'),
    s = Math.min(1, 480 / Math.max(width, height))
  thumb.width = Math.max(1, Math.round(width * s))
  thumb.height = Math.max(1, Math.round(height * s))
  const small = thumb.getContext('2d', { alpha: false })!
  small.imageSmoothingQuality = 'high'
  small.drawImage(copy, 0, 0, thumb.width, thumb.height)
  copy.width = copy.height = 1
  const thumbnail = await jpeg(thumb, 0.82)
  thumb.width = thumb.height = 1
  return { id, taken, blob, width, height, thumbnail }
}
export function download(url: string, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = url
  document.body.append(link)
  link.click()
  link.remove()
}
