# 查找数据集

本文介绍SpatialXomics的公开数据集与个人数据集的搜索、筛选方式，以及数据集列表的排序模式。

作者：陈柯江

问题反馈：如果在使用 SpatialXomics 或阅读文档时发现问题，可通过 [GitHub Issue](https://github.com/NeoNexusX/SpatialXomics/issues) 提交反馈，或联系邮箱：**jydong@xmu.edu.cn**。

## 编辑文件元信息

在“我的数据集”中点击卡片的“编辑”，可以修改样本属性，以及极性、仪器型号、电离源、质量分析器、横纵像素尺寸、分辨力和 m/z。只会提交发生变化的字段，保存成功后卡片立即更新。管理员还可以在公开数据集列表中点击卡片的“编辑”，修改任何公开数据集的元信息。

- 文本最多 128 个字符。选择“其他”可填写自定义内容，只能用英文（可含希腊字母、µ、°），大小写和符号按输入保留，全角标点会自动换成半角；选择“未填写”可清空。
- 伦理审批号照批件填写，可以含中文。人源样本已有的审批号不能清空，没有审批号的数据集改成人源时须一并填写；本来就空着的人源旧数据可以继续空着。
- 数值支持非负小数，留空或填 0 表示未填写。
- 如果服务器调整了数值精度，弹窗会保持打开，提示提交值与实际保存值，并按实际保存值回填表单。
- 弹窗显示修改数量；“重置”恢复打开时的值，“取消”关闭且不保存。
- 校验错误显示在对应字段旁，修正后可重新保存。保存期间表单暂时锁定。
- 谱图模式和存储模式取自原始文件，只读展示；文件名、实验类型和公开状态不在此处修改。



## 操作说明

### 1. 直接搜索查找

#### 1.1 数据集名称介绍

数据集名称在上传时根据所填元数据和文件哈希自动生成。以“0e75ee_Human_Brain_MALDI_20_Positive”为例：

“0e75ee”：文件哈希前六位；“Human”：生物体；“Brain”：取材部位；“MALDI”：离子源；“20”：像素横向尺寸；“Positive”：极性。

用户可根据需求用其中任意一段搜索查找。

![数据集命名规则](https://cdn.neonexus.top/docs/20260908161627268.jpg_view)



#### 1.2 搜索查找

用户可根据需求，在搜索状态栏直接输入需要查找的数据集名称，点击`Search`进行搜索查找。

![image-20260908162509756](https://cdn.neonexus.top/docs/20260908162509801.jpg_view)



### 2. 筛选查找

点击`Add filter`按需求选择筛选条件，再点击`Apply`即可查找目标数据集。

![image-20260914193954370](https://cdn.neonexus.top/docs/20260914193954466.jpg_view)

各筛选条件对应解释如下：

| 筛选字段                 | 对应信息               | 类型     | 选项举例                                                     |
| ------------------------ | ---------------------- | -------- | ------------------------------------------------------------ |
| **Filename**             | 平台生成的数据集文件名 | 文本输入 | 0e75ee_Human_Brain_MALDI_20_Positive                         |
| **Experiment Type**      | 实验/数据类型          | 多选     | imzML、Other                                                 |
| **提交者**               | 数据提交者的用户名     | 文本输入 | —                                                            |
| **Organism**             | 样本物种               | 多选     | Human (Homo sapiens)、Mouse (Mus musculus)、Rat、Zebrafish…  |
| **Organism Part**        | 取材部位/组织          | 多选     | Brain、Heart、Liver、Tumor、Whole organism…                  |
| **Condition**            | 样本状态/实验条件      | 多选     | Control、Disease、Cancer、Drug-treated、Genetic modification… |
| **Sample Stabilization** | 样本稳定化（保存）方式 | 多选     | Fresh、Fresh frozen、Snap frozen、FFPE、Ethanol fixed…       |
| **Growth Conditions**    | 样本培养条件           | 多选     | In vivo、Ex vivo、In vitro、Cell culture、Organoid…          |
| **Tissue Modification**  | 组织前处理方式         | 多选     | None、Cryosectioned、Washed、Stained、Chemical derivatization… |
| **MALDI Matrix**         | MALDI 基质             | 多选     | CHCA、DHB、NEDC、Sinapinic acid、9-AA…                       |
| **Matrix Application**   | 基质涂布方式           | 多选     | Spraying、Sublimation、Spotting、Inkjet printing…            |
| **Solvent**              | 溶剂                   | 多选     | Water、ACN、MeOH、Ethanol、TFA…                              |
| **Polarity**             | 离子极性               | 多选     | Positive、Negative                                           |
| **Ionisation Source**    | 离子源                 | 多选     | MALDI、DESI、SIMS、AP-MALDI、LDI…                            |
| **Instrument Model** | 仪器型号 | 多选 | timsTOF fleX、Orbitrap Exploris 480、iMScope QT、SYNAPT XS 等 |
| **Analyzer** | 质量分析器 | 多选 | Q-TOF、Orbitrap、TOF/TOF、FTICR 等 |

「多选」字段为标签式输入：既可从词表下拉中勾选，也可自由输入；同一字段的多个取值之间为"或"的关系。



### 3.数据集排序方式

点击搜索状态栏右侧的排序下拉框，即可按需选择排序方式，共四种：提交时间从新到旧（默认）、提交时间从旧到新、文件大小从大到小、文件大小从小到大。

![image-20261008174924334](https://cdn.neonexus.top/docs/20261008174924392.jpg_view)

