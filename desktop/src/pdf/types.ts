export interface Rect { left: number; top: number; right: number; bottom: number }

export type RGB = [number, number, number]

export type MarkKind = 'highlight' | 'underline' | 'note' | 'drawing' | 'other'

/** One mark: all the annotations (lines) that belong together. Rects are in display points from the page's top left. */
export interface Mark {
  id: string
  page: number
  kind: MarkKind
  color: RGB
  /** The marked text; empty for notes and drawings. */
  quote: string
  comment: string
  rects: Rect[]
}

export interface PageSize { width: number; height: number }

/** boxes holds left, top, right, bottom per character, in display points from the page's top left. */
export interface PageText { chars: string[]; boxes: Float32Array }

/** What a PDF says about itself, for finding out which paper it is. */
export interface PdfAbout {
  title: string
  author: string
  subject: string
  keywords: string
  /** "D:20240315…" */
  created: string
  /** Of the first pages. */
  text: string
}

export interface NewMark {
  kind: 'highlight' | 'underline'
  color: RGB
  comment: string
  lines: { page: number; rect: Rect }[]
}
