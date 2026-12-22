import { createPdfClient, type PdfClient } from '../pdf/client'
import type { PdfAbout } from '../pdf/types'

const { imports } = window.api

let engine: PdfClient | undefined

/** What a PDF says about itself. */
export function aboutBytes(bytes: Uint8Array): Promise<PdfAbout> {
  engine ??= createPdfClient()
  return engine.about(bytes)
}

/** Of a staged one. */
export const aboutPdf = async (id: string) => aboutBytes(await imports.read(id))

/** Finds out which papers newly listed PDFs are. They're read one at a time, as some are big, and looked up together. */
export async function importPdfs(listed: Promise<string[]>) {
  for (const id of await listed) {
    const about = await aboutPdf(id).catch((e: Error) => e.message)
    void imports.identify(id, about)
  }
}

export const pdfsIn = (data: DataTransfer) => [...data.files].filter((f) => f.name.toLowerCase().endsWith('.pdf'))
