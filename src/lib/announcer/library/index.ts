/** Malayalam commentary clip library (lazy chunk: the engine imports it only when Malayalam is selected). */
export { ClipLibrary, createClipLibrary, type ClipDelivery, type ClipLibraryOptions, type ClipLibraryState, type ClipLibraryStats } from './clipLibrary';
export {
  clipUrl,
  fetchClipManifest,
  fetchSourceManifest,
  indexClips,
  manifestUrl,
  parseClipManifest,
  partId,
  staticNarrationSource,
  type ManifestResult,
  type NarrationSource,
} from './manifest';
export { DEMO_NARRATION_BASE, demoNarrationBase } from './demo';
