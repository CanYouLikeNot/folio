// Share the suggested filename between the review, native save dialog and Web Share.
export function pageFilename(title: string, zip: boolean, fallback = 'Untitled') {
  const stem =
    Array.from(
      title
        .replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '-')
        .trim()
        .replace(/^\.+/, ''),
    )
      .slice(0, 55)
      .join('') || fallback
  return stem + (zip ? '.folio.zip' : '.folio')
}
