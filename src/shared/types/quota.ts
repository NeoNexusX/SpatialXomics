/** GET /users/quota：当前用户的配额，max_total_file_size 的单位是 GB */
export interface UserQuota {
  total_uploaded_size_bytes: number
  file_count: number
  max_files_per_user: number
  max_total_file_size: number
  // 处理配额按「次数」计：已用 = 当前保留的非直转已完成 run 数，上限由管理员设置
  processing_count_used: number
  max_processing_count: number
  download_used: number
  max_download_count: number
}
