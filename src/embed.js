// Optional semantic search through a local Ollama model. Text never leaves the machine.

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

async function request(texts, config, timeout) {
  const url = new URL('/api/embed', config.ollamaUrl)
  if (!LOCAL.has(url.hostname)) throw new Error('ollamaUrl must point at this computer')
  const response = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ model: config.embedModel, input: texts, truncate: true }),
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw new Error(`Ollama answered ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const { embeddings } = await response.json()
  if (embeddings?.length !== texts.length) throw new Error('Ollama returned an unexpected number of embeddings')
  return embeddings.map(unit)
}

function unit(values) {
  const length = Math.hypot(...values) || 1
  return Float32Array.from(values, v => v / length)
}

// nomic models are trained with these task prefixes; other models do not expect them.
const prefix = (kind, config) => (config.embedModel.startsWith('nomic-embed') ? `search_${kind}: ` : '')

export const enabled = (db, config) => Boolean(db.prepare('SELECT 1 FROM vectors WHERE model = ? LIMIT 1').get(config.embedModel))

/** Embeds up to `limit` messages that have no vector yet. Returns how many were done. */
export async function embedPending(db, config, { limit = 32, timeout = 60_000 } = {}) {
  const rows = db.prepare(`SELECT m.id, m.text FROM messages m LEFT JOIN vectors v ON v.message_id = m.id AND v.model = ?
                           WHERE v.message_id IS NULL ORDER BY m.ts DESC LIMIT ?`).all(config.embedModel, limit)
  if (!rows.length) return 0
  const vectors = await request(rows.map(r => prefix('document', config) + r.text.slice(0, 4000)), config, timeout)
  const insert = db.prepare('INSERT OR REPLACE INTO vectors (message_id, model, vec) SELECT id, ?, ? FROM messages WHERE id = ?')
  rows.forEach((r, i) => insert.run(config.embedModel, new Uint8Array(vectors[i].buffer), r.id))
  return rows.length
}

/** Messages closest in meaning, best first: [{ id, similarity }]. */
export async function similar(db, query, config, { limit = 50, timeout = 1500 } = {}) {
  const [q] = await request([prefix('query', config) + query.slice(0, 2000)], config, timeout)
  const found = []
  for (const row of db.prepare('SELECT message_id AS id, vec FROM vectors WHERE model = ?').iterate(config.embedModel)) {
    const v = new Float32Array(row.vec.buffer.slice(row.vec.byteOffset, row.vec.byteOffset + row.vec.byteLength))
    let similarity = 0
    for (let i = 0; i < q.length; i++) similarity += q[i] * v[i]
    found.push({ id: row.id, similarity })
  }
  return found.sort((a, b) => b.similarity - a.similarity).slice(0, limit)
}
