export function isChunkLoadError(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  return error?.name === 'ChunkLoadError' ||
    /failed to fetch dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed/i.test(message);
}
