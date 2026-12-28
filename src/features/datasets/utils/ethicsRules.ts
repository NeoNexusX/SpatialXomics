/**
 * 人源样本必须填写伦理审批号，上传和编辑共用。词表值是 "Human (Homo sapiens)"，自填的 human、
 * H. sapiens 也算，non-human primate 不算；与后端 file_models.py 的 _HUMAN_ORGANISM 保持一致。
 */
export function isHumanOrganism(organism: string): boolean {
  return /(?<!non[- ])\bhumans?\b|sapiens?\b/i.test(organism)
}
