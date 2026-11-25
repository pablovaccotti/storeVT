// Descarga de un archivo generado en el navegador. Se encapsula para poder
// probar el flujo sin depender de `URL.createObjectURL` de jsdom.
export function downloadFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
