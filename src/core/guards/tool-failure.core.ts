export const TOOL_FAILURE_PREFIX = 'Erro: ';

export const toolFailure = (message: string): string => `${TOOL_FAILURE_PREFIX}${message}`;

export const isMarkedToolFailure = (output: string): boolean => output.trimStart().startsWith(TOOL_FAILURE_PREFIX);
