// ipcMain.handle rejections arrive as "Error invoking remote method 'x': Error: <message>"
export function ipcErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback
  return error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
