/**
 * Offer `text` to the person as a file download named `fileName`. Browser only.
 * The object URL is released on the next turn, after the browser has taken the data.
 */
export function downloadText(fileName: string, text: string, mimeType: string = 'application/json'): void {
  const url: string = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link: HTMLAnchorElement = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
