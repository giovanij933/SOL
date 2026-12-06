/**
 * The start-up screen in index.html. It covers the page until the interface mounts, and it
 * reports the failures that would otherwise leave the page blank: a script that did not
 * download or run, a host serving the unbuilt source, an error that unmounted the interface.
 */

interface BootScreen {
  ready(): void;
  fail(error: unknown): void;
}

function bootScreen(): BootScreen | undefined {
  return (window as Window & { __orreryBoot?: BootScreen }).__orreryBoot;
}

/** The interface has mounted: hide the start-up screen. */
export function bootReady(): void {
  bootScreen()?.ready();
}

/** An error escaped rendering and React unmounted the interface: say so on the page. */
export function bootFailed(error: unknown): void {
  console.error(error);
  bootScreen()?.fail(error);
}
