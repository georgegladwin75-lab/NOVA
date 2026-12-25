export type AttachmentDraftFile = {
  name: string
  mime: string
  size: number
  text?: string
  dataUrl?: string
  truncated?: boolean
}

export type AttachmentDraft = {
  image: string | null
  files: AttachmentDraftFile[]
  updatedAt: number
}

const DB_NAME = 'nova-attachment-drafts'
const STORE_NAME = 'drafts'
const DRAFT_KEY = 'current'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Attachment storage could not be opened'))
    request.onblocked = () => reject(new Error('Attachment storage is busy'))
  })
}

export async function saveAttachmentDraft(
  image: string | null,
  files: AttachmentDraftFile[],
): Promise<void> {
  const db = await openDatabase()
  if (!db) return

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    if (!image && files.length === 0) {
      store.delete(DRAFT_KEY)
    } else {
      const draft: AttachmentDraft = { image, files, updatedAt: Date.now() }
      store.put(draft, DRAFT_KEY)
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || new Error('Attachment draft could not be saved'))
    transaction.onabort = () => reject(transaction.error || new Error('Attachment draft save was cancelled'))
  })
  db.close()
}

export async function loadAttachmentDraft(): Promise<AttachmentDraft | null> {
  const db = await openDatabase()
  if (!db) return null

  const draft = await new Promise<AttachmentDraft | null>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(DRAFT_KEY)
    request.onsuccess = () => resolve((request.result as AttachmentDraft | undefined) ?? null)
    request.onerror = () => reject(request.error || new Error('Attachment draft could not be read'))
  })
  db.close()

  if (!draft || !Number.isFinite(draft.updatedAt) || Date.now() - draft.updatedAt > MAX_AGE_MS) {
    await clearAttachmentDraft()
    return null
  }
  if (!Array.isArray(draft.files) || (draft.image !== null && typeof draft.image !== 'string')) {
    await clearAttachmentDraft()
    return null
  }
  return draft
}

export async function clearAttachmentDraft(): Promise<void> {
  const db = await openDatabase()
  if (!db) return

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(DRAFT_KEY)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || new Error('Attachment draft could not be cleared'))
    transaction.onabort = () => reject(transaction.error || new Error('Attachment draft clear was cancelled'))
  })
  db.close()
}
