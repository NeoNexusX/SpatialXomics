import type { IconifyIcon } from '@iconify/vue'
// Outline SVGs from Health Icons (CC0), via @iconify-json/healthicons 1.2.19.
import anatomy from './anatomyIcons.json'

type LegendIcon = `lucide:${string}` | IconifyIcon

const icons = {
  organism: {
    human: 'lucide:person-standing',
    'homo sapiens': 'lucide:person-standing',
    mouse: 'lucide:rat',
    'mus musculus': 'lucide:rat',
    rat: 'lucide:rat',
    'rattus norvegicus': 'lucide:rat',
    zebrafish: 'lucide:fish',
    'danio rerio': 'lucide:fish',
    'fruit fly': 'lucide:bug',
    'drosophila melanogaster': 'lucide:bug',
    arabidopsis: 'lucide:sprout',
    'arabidopsis thaliana': 'lucide:sprout',
    'e. coli': anatomy.bacteria,
    'escherichia coli': anatomy.bacteria,
    yeast: 'lucide:circle-dot',
    'saccharomyces cerevisiae': 'lucide:circle-dot',
  },
  tissue: {
    brain: 'lucide:brain',
    'cerebral cortex': 'lucide:brain',
    heart: anatomy.heart,
    liver: anatomy.liver,
    lung: anatomy.lungs,
    lungs: anatomy.lungs,
    kidney: anatomy.kidneys,
    kidneys: anatomy.kidneys,
    spleen: anatomy.spleen,
    pancreas: anatomy.pancreas,
    intestine: anatomy.intestine,
    'small intestine': anatomy.intestine,
    'large intestine': anatomy.intestine,
    colon: anatomy.intestine,
    stomach: anatomy.stomach,
    skin: 'lucide:layers-3',
    blood: 'lucide:droplet',
    tumor: anatomy.cell,
    tumour: anatomy.cell,
    muscle: anatomy.arm,
    'skeletal muscle': anatomy.arm,
    bone: 'lucide:bone',
    eye: 'lucide:eye',
    embryo: 'lucide:egg',
    fetus: anatomy.fetus,
    'whole organism': 'lucide:person-standing',
  },
  'ion-source': {
    maldi: 'lucide:zap',
    'ap-maldi': 'lucide:zap',
    'ap-smaldi': 'lucide:zap',
    'maldi-2': 'lucide:zap',
    desi: 'lucide:spray-can',
    'nano-desi': 'lucide:spray-can',
    sims: 'lucide:crosshair',
    ldi: 'lucide:flashlight',
    saldi: 'lucide:flashlight',
    laesi: 'lucide:scan-line',
    'ir-maldesi': 'lucide:scan-line',
  },
  analyzer: {
    orbitrap: 'lucide:orbit',
    'orbitrap exploris 480': 'lucide:orbit',
    'orbitrap exploris 240': 'lucide:orbit',
    'orbitrap exploris 120': 'lucide:orbit',
    'q exactive hf': 'lucide:focus',
    'q exactive': 'lucide:focus',
    'timstof flex': 'lucide:waves',
    fticr: 'lucide:magnet',
    tof: 'lucide:timer',
    ftms: 'lucide:audio-lines',
    'q-tof': 'lucide:scan-line',
  },
} satisfies Record<string, Record<string, LegendIcon>>

export type DistributionCategory = keyof typeof icons

const fallback: Record<DistributionCategory, LegendIcon> = {
  organism: 'lucide:microscope',
  tissue: anatomy.tissue,
  'ion-source': 'lucide:zap',
  analyzer: 'lucide:activity',
}

export function getCategoryIcon(
  category: DistributionCategory,
  name: string,
  qualifier?: string,
  folded = false,
): LegendIcon {
  if (folded) return 'lucide:ellipsis'
  const names = qualifier && category === 'organism' ? [qualifier, name] : [name]
  const collection: Record<string, LegendIcon> = icons[category]
  for (const label of names) {
    const key = label.trim().toLowerCase().replace(/\s+/g, ' ')
    if (key === 'other') return 'lucide:ellipsis'
    if (Object.prototype.hasOwnProperty.call(collection, key)) return collection[key]!
  }
  return fallback[category]
}
