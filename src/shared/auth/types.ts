/** POST /user_change 的请求体：username 必须是当前用户，其余只带要改的字段 */
export type UsrProfileUpdate = Partial<Omit<UsrProfile, 'username' | 'identity'>> & {
  username: string
  password?: string
  /** 改邮箱时必填 */
  verify_code?: string
}
export interface User {
  username: string
  email: string
}
export interface UsrSignup extends User {
  password: string
  active: true //default must be True
  verify_code: string
  institution: string
  position: string
  research_field: string
  region: string
  orcid: string
  homepage: string
}

export interface UsrLogin {
  username: string
  password: string
}

export interface UsrProfile extends User {
  identity: string
  institution: string
  position: string
  research_field: string
  region: string
  orcid: string
  homepage: string
}
