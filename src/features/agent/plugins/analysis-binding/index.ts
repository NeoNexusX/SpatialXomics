/**
 * ctx.analysisBinding 服务：把会话和轮次绑定到当前分析的数据。
 *
 * 会话跟着数据集走，问题提交时捕获选中的离子、聚类、像素和注释权重，
 * 工具读取本轮快照。重新生成时另核对旧记录中的选择，避免用错目标。
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { buildAnalysisSelection, buildPageState } from '../../bridge/analysisContext'
import { datasetBinding, onAgentDatasetChange } from '../../bridge/datasetBinding'
import { renderDataset } from '../../bridge/renderDataset'
import type { GuardedCall } from '../agent'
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
    ctx.on('agent/guard', (binding, call) => this.assert(binding, call))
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

  /**
   * 数据集换了就不能继续。工具读的是本轮快照，重新生成时快照可能和原提问的选择不同，
   * 依赖那项选择的工具要拦下。
   */
  assert(binding: AnalysisBinding, call?: GuardedCall): void {
    const current = datasetBinding()
    if (
      current.id !== binding.datasetId ||
      current.generation !== binding.generation ||
      !current.ready
    )
      throw new Error(
        'The analysis dataset changed or is still loading. Submit the question again when ready.',
      )
    const asked = binding.selection
    if (!asked || !call || call.selection === asked) return
    const { tool, selection } = call
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    // get_page combines the cluster summary and the first annotation page.
    if (
      (tool === 'get_kmeans' || tool === 'get_page') &&
      (!same(selection.clusters, asked.clusters) ||
        (asked.kmeansK != null && selection.kmeansK !== asked.kmeansK))
    )
      throw new Error('The selected clusters changed. Submit the question again.')
    if (tool === 'get_pixel_spectrum' && !same(selection.pixel, asked.pixel))
      throw new Error('The selected pixel changed. Submit the question again.')
    if (
      tool === 'get_page' ||
      tool.startsWith('get_annotation') ||
      tool === 'get_ion_image_by_ranks' ||
      tool === 'kegg_pathway_annotations' ||
      tool === 'sxo_kegg_pathway_reverse_search'
    ) {
      if (!same(selection.annotationWeights, asked.annotationWeights))
        throw new Error('Annotation scoring settings changed. Submit the question again.')
      if (asked.annotationOrder != null && selection.annotationOrder !== asked.annotationOrder)
        throw new Error(
          'Annotation ranks changed after this question was submitted. Submit the question again.',
        )
    }
  }
}
