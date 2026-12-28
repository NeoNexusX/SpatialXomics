/** 注释测试共用的数据：采集条件和注释行，各测试只写自己关心的字段 */

import type { Acquisition } from '@/features/vizworkbench/types/acquisition'
import type { IonAnnotation, IonScores } from '@/features/vizworkbench/types/annotation'

/** 能直接开始注释的条件：负离子 MALDI + Orbitrap，对齐后的 centroid 数据 */
export const ACQUISITION: Acquisition = {
  polarity: 'negative',
  ionSource: 'MALDI',
  analyzer: 'Orbitrap',
  resolvingPower: '',
  resolvingPowerMz: '',
  maldiMatrix: '',
  maldiMatrixApplication: '',
  solvent: '',
  spectrumMode: 'centroid',
  storageMode: 'continuous',
}

/** 一行注释：分子、峰和排名都取 id，没有空间评分 */
export function ionRow(
  id: number,
  {
    scores,
    ...fields
  }: Partial<Omit<IonAnnotation, 'scores'>> & { scores?: Partial<IonScores> } = {},
): IonAnnotation {
  return {
    id,
    moleculeId: id,
    adduct: 'M-H',
    fit: 1,
    peak: id,
    axisIndex: id,
    theoMz: 100 + id,
    obsMz: 100 + id,
    errPpm: 0,
    intensity: 1,
    samePeak: [],
    q: 0.01,
    rank: id,
    ...fields,
    scores: {
      mass: 1,
      adduct: 1,
      chaos: null,
      coloc: null,
      spatial: null,
      spatialState: 'na',
      total: 0.7,
      ...scores,
    },
  }
}
