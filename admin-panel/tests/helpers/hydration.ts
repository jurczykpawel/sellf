import type { Locator } from '@playwright/test';

/** Resolves once React has hydrated the element and its click handlers can be relied on. React marks each node
 * it hydrated with `__reactFiber$…` while rendering, before commit; in dev StrictMode then remounts the effects
 * and aborts a request a click started in between. So also wait until the root has committed (`current.child`
 * is null before) and for one more task, which runs its passive effects. */
export async function waitForHydration(target: Locator) {
  await target.first().waitFor({ state: 'visible' });
  await target.first().evaluate(element => new Promise<void>(resolve => {
    const poll = () => {
      const key = Object.keys(element).find(name => name.startsWith('__reactFiber$'));
      let fiber = key && (element as unknown as Record<string, { return: unknown }>)[key];
      while (fiber && fiber.return) fiber = fiber.return as typeof fiber;
      const root = fiber && (fiber as unknown as { stateNode: { current: { child: unknown } } }).stateNode;
      if (root && root.current.child !== null) setTimeout(resolve);
      else requestAnimationFrame(poll);
    };
    poll();
  }));
}
