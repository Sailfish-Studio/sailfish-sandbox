// 上游服务的地址集中在这里，业务代码里不再散落硬编码域名。
// 这个服务的职责就是代理并缓存 Scratch API，所以默认指向上游 Scratch API；
// 部署时可以设置 SAILFISH_*_ORIGIN 环境变量切换到自有网关。
const env = process.env;

export const SCRATCH_API = env.SAILFISH_API_ORIGIN || 'https://api.scratch.mit.edu';
export const SCRATCH_UPLOADS = env.SAILFISH_UPLOADS_ORIGIN || 'https://uploads.scratch.mit.edu';
export const SCRATCH_ASSETS = env.SAILFISH_ASSETS_ORIGIN || 'https://assets.scratch.mit.edu';
export const SCRATCH_PROJECTS = env.SAILFISH_PROJECTS_ORIGIN || 'https://projects.scratch.mit.edu';
export const SCRATCH_TRANSLATE = env.SAILFISH_TRANSLATE_ORIGIN || 'https://translate-service.scratch.mit.edu';
export const SCRATCH_SYNTH = env.SAILFISH_SYNTH_ORIGIN || 'https://synthesis-service.scratch.mit.edu';
export const SAILFISH_WEBSITE = env.SAILFISH_WEBSITE || 'https://sailfish.studio';
