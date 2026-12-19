/**
 * ctx.analysisBinding 服务：把会话和轮次绑定到当前分析的数据。
 *
 * 会话跟着数据集走，问题提交时捕获选中的离子、聚类、像素和注释权重，
 * 工具读取本轮快照。重新生成时另核对旧记录中的选择，避免用错目标。
 */

import { Context, Service } from '@deepseek-ai/cordis'
import {
  buildAnalysisSelection,
  buildPageState,
  annotationSelection,
  clusterSelection,
  pixelSelection,
} from '../../bridge/analysisContext'
import { datasetBinding, onAgentDatasetChange } from '../../bridge/datasetBinding'
import { renderDataset } from '../../bridge/renderDataset'
import type { AnalysisBinding } from '../session'

declare module '@deepseek-ai/cordis' {
  interface Context {
    analysisBinding: AnalysisBindingService
  }
  interface Events {
    /** 换了数据集或重新加载，当前轮次和会话都作废 */
    'analysis-binding/changed'(): void
  }
}

export class AnalysisBindingService extends Service {
  static inject = ['systemPrompt']

  constructor(ctx: Context) {
    super(ctx, 'analysisBinding')
    let generation = datasetBinding().generation
    ctx.effect(() =>
      onAgentDatasetChange((binding) => {
        if (binding.generation === generation) return
        generation = binding.generation
        ctx.emit('analysis-binding/changed')
      }),
    )
    ctx.on('agent/guard', (binding, toolName, selection) =>
      this.assert(binding, toolName, selection),
    )
    ctx.on('agent/pre-turn', ({ plan, turnId }, next) => {
      const events = next()
      const { binding } = plan
      if (!binding.datasetId && !binding.page.selectedIon) return events
      return [
        ...events,
        {
          type: 'message',
          turnId,
          origin: 'context',
          message: {
            role: 'user',
            content: `[Analysis context captured for this question]
${JSON.stringify({ datasetId: binding.datasetId, selectedIon: binding.page.selectedIon, selection: binding.selection })}
Page tools use the state captured for this question. Changes on screen apply to the next question.`,
          },
        },
      ]
    })
    ctx.systemPrompt.section({
      key: 'dataset',
      order: 10,
      render: ({ binding }) =>
        binding.page.dataset ? `## Dataset Context\n${renderDataset(binding.page.dataset)}` : '',
    })
  }

  /** 当前数据集，决定打开哪段会话 */
  datasetId(): string {
    return datasetBinding().id
  }

  /** 捕获提问时的数据身份和页面选择 */
  capture(): AnalysisBinding {
    return { ...this.captureDataset(), selection: buildAnalysisSelection() }
  }

  /** 只捕获数据身份，用于和具体选择无关的操作（如压缩） */
  captureDataset(): AnalysisBinding {
    const current = datasetBinding()
    return { datasetId: current.id, generation: current.generation, page: buildPageState() }
  }

  /** 重新生成时沿用原来的选择，换成当前的加载代次。导入的对话可能来自别的数据集，这时重新捕获 */
  rebase(binding: AnalysisBinding): AnalysisBinding {
    const current = datasetBinding()
    if (binding.datasetId !== current.id) return this.capture()
    return { ...binding, generation: current.generation }
  }

  /** A running turn owns its selection. Only a replay or a call without a
   * snapshot can need a comparison against a different selection. */
  assert(
    binding: AnalysisBinding,
    toolName?: string,
    captured?: AnalysisBinding['selection'],
  ): void {
    const current = datasetBinding()
    if (
      current.id !== binding.datasetId ||
      current.generation !== binding.generation ||
      !current.ready
    )
      throw new Error(
        'The analysis dataset changed or is still loading. Submit the question again when ready.',
      )
    if (!binding.selection || !toolName || captured === binding.selection) return
    // get_page combines the cluster summary and the first annotation page.
    if (toolName === 'get_kmeans' || toolName === 'get_page') {
      const selection = captured ?? clusterSelection()
      if (
        JSON.stringify(selection.clusters) !== JSON.stringify(binding.selection.clusters) ||
        (binding.selection.kmeansK != null && selection.kmeansK !== binding.selection.kmeansK)
      )
        throw new Error('The selected clusters changed. Submit the question again.')
    }
    if (
      toolName === 'get_pixel_spectrum' &&
      JSON.stringify(captured ? captured.pixel : pixelSelection()) !==
        JSON.stringify(binding.selection.pixel)
    )
      throw new Error('The selected pixel changed. Submit the question again.')
    if (
      toolName === 'get_page' ||
      toolName.startsWith('get_annotation') ||
      toolName === 'get_ion_image_by_ranks' ||
      toolName === 'kegg_pathway_annotations' ||
      toolName === 'sxo_kegg_pathway_reverse_search'
    ) {
      const selection = captured ?? annotationSelection()
      if (
        JSON.stringify(selection.annotationWeights) !==
        JSON.stringify(binding.selection.annotationWeights)
      ) {
        throw new Error('Annotation scoring settings changed. Submit the question again.')
      }
      if (
        binding.selection.annotationOrder != null &&
        selection.annotationOrder !== binding.selection.annotationOrder
      ) {
        throw new Error(
          'Annotation ranks changed after this question was submitted. Submit the question again.',
        )
      }
    }
  }
}
