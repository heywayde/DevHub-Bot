import { inspect } from "node:util";

export type LogContext = Readonly<Record<string, unknown>>;
export type LogLevel = "debug" | "info" | "success" | "warn" | "error";

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  success(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

const priorities: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  success: 20,
  warn: 30,
  error: 40,
};

const colors: Record<LogLevel, string> = {
  debug: "\u001b[90m",
  info: "\u001b[36m",
  success: "\u001b[32m",
  warn: "\u001b[33m",
  error: "\u001b[31m",
};
const resetColor = "\u001b[0m";
const minimumLevel = process.env.NODE_ENV === "development" ? "debug" : "info";
const useColors = Boolean(process.stdout.isTTY && process.env.NO_COLOR === undefined);

function serializeContext(context: LogContext): LogContext {
  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack }
        : value,
    ]),
  );
}

function writeLog(
  scope: string,
  level: LogLevel,
  message: string,
  context: LogContext = {},
): void {
  if (priorities[level] < priorities[minimumLevel]) return;

  const timestamp = new Date().toLocaleTimeString();
  const label = `[${scope}]: ${level.toUpperCase()}`;
  const prefix = useColors ? `${colors[level]}${timestamp} ${label}${resetColor}` : `${timestamp} ${label}`;
  const contextText =
    Object.keys(context).length > 0
      ? ` ${inspect(serializeContext(context), {
          colors: useColors,
          depth: 5,
          compact: true,
          breakLength: 100,
        })}`
      : "";
  const line = `${prefix} ${message}${contextText}`;

  switch (level) {
    case "debug":
      console.debug(line);
      break;
    case "info":
      console.info(line);
      break;
    case "success":
      console.log(line);
      break;
    case "warn":
      console.warn(line);
      break;
    case "error":
      console.error(line);
      break;
  }
}

export function createLogger(scope: string): Logger {
  const label = scope.trim().toUpperCase();
  if (!label) throw new Error("Logger scope must not be empty.");

  return {
    debug: (message, context) => writeLog(label, "debug", message, context),
    info: (message, context) => writeLog(label, "info", message, context),
    success: (message, context) => writeLog(label, "success", message, context),
    warn: (message, context) => writeLog(label, "warn", message, context),
    error: (message, context) => writeLog(label, "error", message, context),
  };
}

export const logger = createLogger("DEVHUB");
export const modmailLogger = createLogger("MODMAIL SYSTEM");
