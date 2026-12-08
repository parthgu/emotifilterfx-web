/**
 * Reads a `facey.*` key from localStorage. A value saved under the project's
 * old name (`emotifilterfx.*`) is moved to the new key the first time, so a
 * stored baseline or choice survives the rename. Throws where storage is
 * blocked, like localStorage itself.
 */
export function readStored(key: string): string | null {
  const value = localStorage.getItem(key)
  if (value !== null) return value
  const oldKey = key.replace(/^facey\./, 'emotifilterfx.')
  const old = localStorage.getItem(oldKey)
  if (old !== null) {
    localStorage.setItem(key, old)
    localStorage.removeItem(oldKey)
  }
  return old
}
