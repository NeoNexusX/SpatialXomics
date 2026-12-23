/** PubChem 的一条化合物记录，缺失的文字字段为空串 */
export interface PubChemCompound {
  cid: number
  title: string
  molecularFormula: string
  molecularWeight: number
  iupacName: string
  smiles: string
  inchi: string
  inchiKey: string
  pubchemUrl: string
  /** 2D 结构图（PNG） */
  structureImageUrl: string
}

export class PubChemNotFoundError extends Error {
  constructor(query: string) {
    super(`No PubChem results for "${query}".`)
    this.name = 'PubChemNotFoundError'
  }
}
