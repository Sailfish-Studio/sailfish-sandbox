import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import {isDevelopment} from './environment.ts';

const format = winston.format.combine(
  winston.format.timestamp(),
  winston.format.splat(),
  winston.format.printf((info) => `[${String(info.timestamp)}] ${info.level}: ${String(info.message)}`)
);

const logger = winston.createLogger({
  level: isDevelopment ? 'debug' : 'info',
  format: format
});

logger.add(new DailyRotateFile({
  filename: '%DATE%.log',
  // LOGS_DIRECTORY is used by systemd services with the LogsDirectory= directive
  dirname: process.env.LOGS_DIRECTORY || 'logs',
  datePattern: 'YYYY-MM-DD',
  maxFiles: '7d',
  createSymlink: true
}));

logger.add(new winston.transports.Console({
  format: winston.format.combine(
    // Include color when logging to console, not when logging to file (results in ugly escape codes)
    winston.format.colorize(),
    format
  )
}));

export {logger};
export default logger;
