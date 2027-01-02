/** Director as Daddy can see it: one answer to "principal:director:v1" on Pi's own event bus. */
import { createEventBus } from "@earendil-works/pi-coding-agent";

/** `leads` undefined: a Director that does not have it yet. `null`: no Director at all. `tell`: it can say a line. */
export function directorEvents(leads?: (() => unknown) | null, tell?: (text: string, level: string) => unknown) {
  const events = createEventBus();
  let asked = 0;
  if (leads !== null)
    events.on("principal:director:v1", (request) => {
      asked++;
      (request as { reply(answer: object): void }).reply({
        version: 1,
        ...(leads ? { leads } : {}),
        ...(tell ? { tell } : {}),
      });
    });
  return { events, asked: () => asked };
}
