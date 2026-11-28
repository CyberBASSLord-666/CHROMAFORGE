import type { Page } from '@playwright/test';
type Sim = { message(data: number[]): void; plugged(connected: boolean): void };
declare global {
  interface Window {
    chromaforgeTestMidi: Sim;
  }
}

export async function installSimulatedInput(page: Page, name = 'Test USB keyboard') {
  await page.addInitScript((deviceName) => {
    class Input extends EventTarget {
      readonly type = 'input';
      readonly id = 'test:keyboard';
      readonly name = deviceName;
      state = 'connected';
      async open() {
        return this;
      }
      async close() {
        return this;
      }
    }
    const input = new Input();
    const access = Object.assign(new EventTarget(), { inputs: new Map([[input.id, input]]) });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => access,
    });
    window.chromaforgeTestMidi = {
      message(data) {
        if (input.state === 'connected')
          input.dispatchEvent(
            Object.assign(new Event('midimessage'), { data: Uint8Array.from(data) }),
          );
      },
      plugged(connected) {
        input.state = connected ? 'connected' : 'disconnected';
        access.dispatchEvent(Object.assign(new Event('statechange'), { port: input }));
      },
    };
  }, name);
}
