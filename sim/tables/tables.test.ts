// The simulated table buckets: the catalog's answers, SQL over a table and over a file, and imports.
import { describe, expect, it } from 'vitest'
import { body, call, groupId, simulation, tokenOf } from '../datasets/testing'
import { runSelect } from './sql'

const relation = {
  columns: [{ name: 'site', type: 'Utf8' as const }, { name: 'ph', type: 'Float64' as const }],
  rows: [{ site: 'Giessen', ph: 6 }, { site: 'Marburg', ph: 7 }, { site: 'Giessen', ph: 5 }, { site: 'Marburg', ph: null }],
}

describe('the small SQL', () => {
  it('groups, orders and limits', () => {
    const answer = runSelect('SELECT site, count(*) AS n, avg(ph) FROM soil GROUP BY site ORDER BY avg(ph) DESC LIMIT 1;', { soil: relation })
    expect(answer.columns.map((column) => column.name)).toEqual(['site', 'n', 'avg(ph)'])
    expect(answer.rows).toEqual([{ site: 'Marburg', n: 2, 'avg(ph)': 7 }])
  })

  it('binds AND before OR and skips empty cells in a comparison', () => {
    const answer = runSelect(`select ph from soil where site = 'Marburg' and ph > 6.5 or ph < 5.5`, { soil: relation })
    expect(answer.rows).toEqual([{ ph: 7 }, { ph: 5 }])
  })

  it('says why it refuses a query', () => {
    expect(() => runSelect('delete from soil', { soil: relation })).toThrow('Expected SELECT')
    expect(() => runSelect('select colour from soil', { soil: relation })).toThrow('No field named colour')
    expect(() => runSelect('select site, count(*) from soil', { soil: relation })).toThrow('GROUP BY')
  })
})

describe('table buckets', () => {
  const setup = async () => {
    const sim = simulation()
    const token = tokenOf(sim, 'Lena Fischer')
    const { buckets } = await body(call(sim, `/data/groups/${groupId(sim, 'Plant genomics')}/table-buckets`, { token }))
    const catalog = (path: string, init: RequestInit = {}) => sim.handle(new Request(`http://127.0.0.1:5173/iceberg/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } }))
    return { sim, token, name: buckets[0].name as string, catalog }
  }

  it('answer the catalog and tell an ordinary bucket apart', async () => {
    const { name, catalog } = await setup()
    expect(await body(catalog(`/config?warehouse=${name}`))).toMatchObject({ overrides: { prefix: name } })
    const ordinary = await catalog('/config?warehouse=plant-genomics-raw')
    expect(ordinary.status).toBe(400)
    expect((await ordinary.json()).error).toMatchObject({ type: 'BadRequestException', message: 'plant-genomics-raw is no table bucket' })
    expect((await body(catalog(`/${name}/namespaces`))).namespaces).toEqual([['expression'], ['field']])
  })

  it('send snapshot ids as numbers, which JSON.parse alone would round', async () => {
    const { name, catalog } = await setup()
    const text = await (await catalog(`/${name}/namespaces/field/tables/samples`)).text()
    expect(text).toMatch(/"current-snapshot-id":\d{19}/)
  })

  it('run SQL over a table and over a file', async () => {
    const { sim, token, name } = await setup()
    const ask = (bucket: string, sql: string, tables: object) => body(call(sim, `/data/buckets/${bucket}/sql`, { method: 'POST', token, body: JSON.stringify({ sql, tables }) }))
    expect((await ask(name, 'select count(*) as n from samples', { samples: { table: 'field.samples' } })).rows).toEqual([{ n: 96 }])
    expect((await ask(name, 'select count(*) as n from samples', { samples: { table: 'field.samples', release: '2026-10' } })).rows).toEqual([{ n: 64 }])
    const file = await ask('plant-genomics-raw', 'select condition, count(*) as n from input group by condition order by condition', { input: { key: 'metadata/samples.csv' } })
    expect(file.rows.map((row: { condition: string }) => row.condition)).toEqual(['control', 'drought', 'heat'])
  })

  it('make a table from an uploaded file and append to it', async () => {
    const { sim, token, name } = await setup()
    const send = async (text: string, mode: string) => {
      const form = new FormData()
      form.append('file', new Blob([text]), 'plots.csv')
      form.append('options', JSON.stringify({ mode, filename: 'plots.csv' }))
      const headers = { Authorization: `Bearer ${token}` }
      return sim.handle(new Request(`http://127.0.0.1:5173/api/v1/data/buckets/${name}/tables/trial/plots/import`, { method: 'POST', headers, body: form }))
    }
    expect(await body(send('plot,yield\nA1,4.5\nA2,3.9\n', 'create'))).toMatchObject({ created_namespace: true, created_table: true, row_count: 2 })
    expect((await send('plot,yield\nB1,4.1\n', 'create')).status).toBe(409)
    expect(await body(send('plot,yield\nB1,4.1\n', 'append'))).toMatchObject({ created_table: false, row_count: 1 })
  })
})
