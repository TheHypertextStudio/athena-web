/**
 * The network call every outbound request from this Worker goes through.
 *
 * @remarks
 * workerd rejects the global `fetch` with "Illegal invocation" when it is called as a method of
 * another object, which is what `dependencies.fetch(url)` does when `dependencies` holds the global
 * itself. Node and the Workers test runtime accept it, so only the deployed Worker shows the
 * failure. This wrapper calls the global on its own.
 *
 * @param input - The request, or its URL.
 * @param init - Request options, passed on unchanged.
 * @returns the response from the global `fetch`.
 */
export const workerFetch: typeof fetch = (input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, init);
