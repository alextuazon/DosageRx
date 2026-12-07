// Hand a PDF to the iPhone share sheet (Save to Files, AirDrop, Print...). Where the browser
// cannot share files, it is downloaded instead. Returns a short status line ('' if cancelled).

export async function shareOrDownload(bytes: Uint8Array, name: string, title: string): Promise<string> {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
  const file = new File([blob], name, { type: 'application/pdf' })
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
