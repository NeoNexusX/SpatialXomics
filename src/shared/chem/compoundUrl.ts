/** 常见数据库编号的条目页面；认不出的编号返回 null */
export function compoundUrl(id: string): string | null {
  if (/^HMDB\d{5,}$/.test(id)) return `https://hmdb.ca/metabolites/${id}`
  if (/^LM[A-Z]{2}\d{8}$/.test(id)) return `https://www.lipidmaps.org/databases/lmsd/${id}`
  if (/^C\d{5}$/.test(id)) return `https://www.kegg.jp/entry/${id}`
  if (/^CHEBI:\d+$/.test(id)) return `https://www.ebi.ac.uk/chebi/searchId.do?chebiId=${id}`
  return null
}
