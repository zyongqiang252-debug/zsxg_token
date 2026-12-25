/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { DocumentCache, StoredIndex } from './document-index'
import type {
  ResearchReport,
  ResearchSource,
  SavedDocument,
} from './research-workflow'

export type SemanticPassage = ResearchSource & { text: string; score: number }
type Chunk = ResearchSource & { text: string }
export type SemanticIndex = {
  key: string
  model: string
  chunks: (ResearchSource & { from: number; to: number })[]
  vectors: number[][]
}

export function chunkCount(documents: SavedDocument[]) {
  if (
    !documents.length ||
    documents.length > 20 ||
    documents.reduce((sum, doc) => sum + [...doc.text].length, 0) > 120000
  ) {
    throw new Error('Invalid search corpus')
  }
  return documents.reduce((n, d) => {
    const length = [...d.text].length
    return n + (length ? 1 + Math.max(0, Math.ceil((length - 600) / 520)) : 0)
  }, 0)
}

export function semanticChunks(documents: SavedDocument[]): Chunk[] {
  chunkCount(documents)
  const chunks: Chunk[] = []
  for (const doc of documents) {
    const text = [...doc.text]
    for (let start = 0; start < text.length; start += 520) {
      const end = Math.min(start + 600, text.length)
      chunks.push({
        id: `S${chunks.length + 1}`,
        documentId: doc.id,
        name: doc.name,
        start,
        end,
        text: text.slice(start, end).join(''),
      })
      if (end === text.length) break
    }
  }
  if (!chunks.length) throw new Error('Empty search corpus')
  return chunks
}

function unitVector(value: unknown): number[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 8192 ||
    !value.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))
  ) {
    throw new Error('Invalid embedding vector')
  }
  const norm = Math.sqrt(
    value.reduce((sum: number, n: number) => sum + n * n, 0)
  )
  if (!Number.isFinite(norm) || norm <= 0) {
    throw new Error('Invalid embedding norm')
  }
  return value.map((n: number) => n / norm)
}

// Change detector for immutable document IDs, also works on HTTP origins.
function documentVersion(doc: SavedDocument) {
  let hash = 2166136261
  for (let i = 0; i < doc.text.length; i++) {
    hash = Math.imul(hash ^ doc.text.charCodeAt(i), 16777619)
  }
  return [doc.created_at, doc.text.length, hash].join(':')
}

export async function semanticSearch(options: {
  documents: SavedDocument[]
  query: string
  model: string
  token: string
  signal: AbortSignal
  cache?: DocumentCache
  index: SemanticIndex | null
  onProgress: (done: number, total: number) => void
}): Promise<{ index: SemanticIndex; passages: SemanticPassage[] }> {
  const count = chunkCount(options.documents)
  if (
    !count ||
    !options.query.trim() ||
    [...options.query].length > 1000 ||
    !options.model.trim() ||
    !options.token.trim()
  ) {
    throw new Error('Invalid semantic search input')
  }
  const key = JSON.stringify(options.documents.map((doc) => [doc.id, doc.text]))
  const reusable =
    options.index?.key === key && options.index.model === options.model.trim()
  let done = 0
  let total = 1
  const embed = async (input: string[]): Promise<number[][]> => {
    options.signal.throwIfAborted()
    options.onProgress(done, total)
    const response = await fetch('/v1/embeddings', {
      method: 'POST',
      signal: options.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.token.trim()}`,
      },
      body: JSON.stringify({ model: options.model.trim(), input }),
    })
    if (!response.ok) {
      throw new Error(`Embedding request failed (${response.status})`)
    }
    const json: { data?: { index: number; embedding: unknown }[] } =
      await response.json()
    if (!json.data || json.data.length !== input.length) {
      throw new Error('Incomplete embedding batch')
    }
    const ordered = [...json.data].sort((a, b) => a.index - b.index)
    const vectors = ordered.map((item, index) => {
      if (item.index !== index) throw new Error('Invalid embedding index')
      return unitVector(item.embedding)
    })
    options.signal.throwIfAborted()
    done++
    options.onProgress(done, total)
    return vectors
  }
  const texts = new Map(options.documents.map((doc) => [doc.id, doc.text]))
  const excerpt = (id: number, from: number, to: number) => {
    const text = texts.get(id)
    if (text === undefined) throw new Error('Missing indexed source')
    return text.slice(from, to)
  }
  async function discardIncompatibleIndex(): Promise<never> {
    await options.cache
      ?.invalidate?.(options.documents.map((doc) => doc.id))
      .catch(() => undefined)
    throw new Error('Embedding model dimensions changed')
  }
  let index = options.index
  if (!reusable || !index) {
    const chunks: SemanticIndex['chunks'] = []
    const vectors: number[][] = []
    const missing: number[] = []
    const pending: {
      id: number
      version: string
      start: number
      end: number
    }[] = []
    for (const doc of options.documents) {
      if (!doc.text) continue
      const version = documentVersion(doc)
      const saved = await options.cache?.get(doc.id).catch(() => undefined)
      options.signal.throwIfAborted()
      if (
        saved?.version === version &&
        saved.offsets.length === saved.vectors.length &&
        saved.vectors.length === chunkCount([doc])
      ) {
        for (const [start, end, from, to] of saved.offsets) {
          chunks.push({
            id: `S${chunks.length + 1}`,
            documentId: doc.id,
            name: doc.name,
            start,
            end,
            from,
            to,
          })
        }
        vectors.push(...saved.vectors)
      } else {
        const start = chunks.length
        let from = 0
        for (const chunk of semanticChunks([doc])) {
          missing.push(chunks.length)
          chunks.push({
            id: `S${chunks.length + 1}`,
            documentId: doc.id,
            name: doc.name,
            start: chunk.start,
            end: chunk.end,
            from,
            to: from + chunk.text.length,
          })
          from += [...chunk.text].slice(0, 520).join('').length
        }
        vectors.length = chunks.length
        pending.push({ id: doc.id, version, start, end: chunks.length })
      }
    }
    total += Math.ceil(missing.length / 16)
    for (let start = 0; start < missing.length; start += 16) {
      const batch = missing.slice(start, start + 16)
      const values = await embed(
        batch.map((i) => {
          const c = chunks[i]
          return excerpt(c.documentId, c.from, c.to)
        })
      )
      batch.forEach((i, j) => {
        vectors[i] = values[j]
      })
    }
    if (vectors.some((v) => v.length !== vectors[0].length)) {
      return discardIncompatibleIndex()
    }
    for (const { id, version, start, end } of pending) {
      options.signal.throwIfAborted()
      const record: StoredIndex = {
        version,
        offsets: chunks
          .slice(start, end)
          .map((c) => [c.start, c.end, c.from, c.to]),
        vectors: vectors.slice(start, end),
      }
      await options.cache?.put(id, record).catch(() => undefined)
    }
    index = { key, model: options.model.trim(), chunks, vectors }
  }
  const [query] = await embed([options.query.trim()])
  if (query.length !== index.vectors[0].length) {
    return discardIncompatibleIndex()
  }
  const passages = index.chunks
    .map((chunk, i) => ({
      ...chunk,
      score: index.vectors[i].reduce((sum, n, j) => sum + n * query[j], 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
  return {
    index,
    passages: passages.map(({ from, to, ...passage }, i) => ({
      ...passage,
      text: excerpt(passage.documentId, from, to),
      id: `S${i + 1}`,
    })),
  }
}

export async function answerPassages(options: {
  question: string
  passages: SemanticPassage[]
  model: string
  token: string
  language: string
  signal: AbortSignal
}): Promise<ResearchReport> {
  options.signal.throwIfAborted()
  if (!options.question.trim() || options.passages.length < 1) {
    throw new Error('Missing search evidence')
  }
  const response = await fetch('/v1/agent/chat/completions', {
    method: 'POST',
    signal: options.signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.token.trim()}`,
    },
    body: JSON.stringify({
      model: options.model.trim(),
      task: 'answer',
      question: options.question,
      context: JSON.stringify({ response_language: options.language }),
      max_tokens: 8192,
      documents: options.passages.map((item) => ({
        id: item.id,
        name: item.name,
        text: item.text,
      })),
      reasoning_effort: options.model
        .trim()
        .toLowerCase()
        .startsWith('deepseek-')
        ? 'none'
        : undefined,
    }),
  })
  if (!response.ok) {
    throw new Error(`Answer request failed (${response.status})`)
  }
  const data: {
    choices?: { finish_reason?: string; message?: { content?: string } }[]
  } = await response.json()
  const choice = data.choices?.[0]
  if (
    !choice?.message?.content?.trim() ||
    (choice.finish_reason && choice.finish_reason !== 'stop')
  ) {
    throw new Error('Incomplete answer')
  }
  options.signal.throwIfAborted()
  const ids = new Set(options.passages.map((item) => item.id))
  for (const marker of choice.message.content.matchAll(/\[(S\d+)\]/g)) {
    if (!ids.has(marker[1])) throw new Error('Unknown citation')
  }
  return {
    kind: 'answer',
    body: choice.message.content,
    sources: options.passages.map(({ id, documentId, name, start, end }) => ({
      id,
      documentId,
      name,
      start,
      end,
    })),
  }
}
