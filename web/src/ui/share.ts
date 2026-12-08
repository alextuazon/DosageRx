// Hand a file to the iPhone share sheet (a PDF: Save to Files, AirDrop; a photo: Save Image to
// Photos). Where the browser cannot share files, it is downloaded instead. Returns a short status line ('' if cancelled).

export async function shareOrDownload(bytes: Uint8Array | Blob, name: string, title: string, type = 'application/pdf'): Promise<string> {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as Uint8Array<ArrayBuffer>], { type })
  const file = new File([blob], name, { type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return 'Shared.'
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return ''
      throw e
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return `Saved ${name}.`
}
