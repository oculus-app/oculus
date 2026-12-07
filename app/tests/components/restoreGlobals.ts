/**
 * Puts back the globals a linkedom test replaced. First it lets pending
 * zero-delay timers run: Radix's focus scope dispatches a `CustomEvent` on a
 * timer after it unmounts, and once `CustomEvent` is the runtime's own again,
 * linkedom's `dispatchEvent` throws on it ("Attempted to assign to readonly
 * property") in whichever file runs next.
 */
export async function restoreGlobals(globals: object, previous: PropertyDescriptorMap): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
