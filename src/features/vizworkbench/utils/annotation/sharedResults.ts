/**
 * 当前的注释结果。由 useAnnotation 写入（结果到达、更新、清空时整体替换引用），区域比较的
 * 导出从这里读，把有差异的离子对上注释。
 */

import { shallowRef } from 'vue'
import type { IonAnnotation, Molecule } from '@/features/vizworkbench/types/annotation'

export const annotationIons = shallowRef<IonAnnotation[]>([])

export const annotationMolecules = shallowRef<Map<number, Molecule>>(new Map())
