/** Resolves once web fonts are ready and every <img> under `root` has loaded or failed (max `timeoutMs`). */
export async function waitForAssets(root: HTMLElement, timeoutMs = 8000): Promise<void> {
  const deadline = new Promise<void>(r => setTimeout(r, timeoutMs));
  const work = (async () => {
    // let FitText and late theme stylesheets settle first
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await document.fonts?.ready;
    const imgs = Array.from(root.querySelectorAll('img'));
    await Promise.all(
      imgs.map(img =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>(r => {
              img.addEventListener('load', () => r(), { once: true });
              img.addEventListener('error', () => r(), { once: true });
            })
      )
    );
    await document.fonts?.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  })();
  await Promise.race([work, deadline]);
}
