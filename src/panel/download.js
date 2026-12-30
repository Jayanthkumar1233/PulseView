/** Saves text as a file through a normal browser download. */
export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(0, 80);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
