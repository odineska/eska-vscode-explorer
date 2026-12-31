/** Create the body for an open disclosure, or once on the first actual expansion. */
export function mountCollectionBody(details: HTMLDetailsElement, body: () => HTMLElement): void {
  if (details.open) {
    details.append(body());
    return;
  }
  const mount = () => {
    // A queued toggle can arrive after a search or backend refresh replaced the card.
    if (!details.open || !details.isConnected) return;
    details.removeEventListener("toggle", mount);
    details.append(body());
  };
  details.addEventListener("toggle", mount);
}
