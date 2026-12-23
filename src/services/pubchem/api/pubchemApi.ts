/**
 * PubChem PUG REST 按名称查询：允许跨域，不需要 key，限每秒 5 次请求。
 * 文档：https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest
 */

import axios from 'axios'
import { PubChemNotFoundError, type PubChemCompound } from '../types/pubchem'
import { errorText } from '@/shared/utils/errorText'
import { httpStatus } from '@/shared/utils/httpStatus'
import { sleep } from '@/shared/utils/sleep'

const PUBCHEM_BASE = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug'
/** 官方上限是间隔 200 ms，多留 20 ms */
const MIN_INTERVAL_MS = 220
const PROPERTIES =
  'Title,MolecularFormula,MolecularWeight,IUPACName,SMILES,ConnectivitySMILES,IsomericSMILES,InChI,InChIKey'

const pcClient = axios.create({ baseURL: PUBCHEM_BASE, timeout: 15000 })

/** 查过的名称不再发请求；null 表示 PubChem 没有这个名称 */
const cache = new Map<string, PubChemCompound | null>()
let nextRequestAt = 0

function waitForSlot(): Promise<void> {
  const now = Date.now()
  const startAt = Math.max(now, nextRequestAt)
  nextRequestAt = startAt + MIN_INTERVAL_MS
  return sleep(startAt - now)
}

/** 名称对应的第一个化合物，没有时返回 null */
async function fetchCompound(name: string): Promise<PubChemCompound | null> {
  await waitForSlot()
  let p: Record<string, unknown> | undefined
  try {
    const res = await pcClient.get<{
      PropertyTable?: { Properties?: Record<string, unknown>[] }
    }>(`/compound/name/${encodeURIComponent(name)}/property/${PROPERTIES}/JSON`)
    p = res.data.PropertyTable?.Properties?.[0]
  } catch (error) {
    if (httpStatus(error) === 404) return null
    throw new Error(`PubChem request failed: ${errorText(error)}`)
  }
  if (!p) return null
  const cid = Number(p.CID)
  return {
    cid,
    title: String(p.Title ?? ''),
    molecularFormula: String(p.MolecularFormula ?? ''),
    molecularWeight: Number(p.MolecularWeight ?? 0),
    iupacName: String(p.IUPACName ?? ''),
    smiles: String(p.SMILES ?? p.ConnectivitySMILES ?? p.IsomericSMILES ?? ''),
    inchi: String(p.InChI ?? ''),
    inchiKey: String(p.InChIKey ?? ''),
    pubchemUrl: `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`,
    structureImageUrl: `${PUBCHEM_BASE}/compound/cid/${cid}/PNG`,
  }
}

/** 按名称查化合物；查不到时抛 {@link PubChemNotFoundError} */
export async function searchPubChemByName(name: string): Promise<PubChemCompound> {
  const query = name.trim()
  if (!cache.has(query)) cache.set(query, query ? await fetchCompound(query) : null)
  const compound = cache.get(query)
  if (!compound) throw new PubChemNotFoundError(query)
  return compound
}
