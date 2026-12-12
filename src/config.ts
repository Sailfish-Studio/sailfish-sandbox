export interface AppConfig {
  allowOrigins: string;
  port: string | number;
  unixSocketPermissions: number;
}

export const APP: AppConfig = {
  allowOrigins: '*',
  port: process.env.PORT || 8080,
  unixSocketPermissions: 0o777
};
