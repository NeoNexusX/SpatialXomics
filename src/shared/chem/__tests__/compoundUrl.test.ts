import { expect, it } from 'vitest'
import { compoundUrl } from '../compoundUrl'

it('links well-known database IDs', () => {
  expect(compoundUrl('HMDB0240254')).toBe('https://hmdb.ca/metabolites/HMDB0240254')
  expect(compoundUrl('LMGP01010005')).toContain('lipidmaps.org')
  expect(compoundUrl('C00031')).toContain('kegg.jp')
  expect(compoundUrl('CHEBI:17234')).toContain('ebi.ac.uk')
  expect(compoundUrl('TEST0001')).toBeNull()
})
