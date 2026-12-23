import { EventEmitter } from 'node:events';

/**
 * In-process pub/sub that feeds the SSE endpoints. Topics: `user:<id>` and `group:<id>`.
 * One Node process serves everything, so no broker is needed; clients also refetch on reconnect.
 */
const emitter = new EventEmitter().setMaxListeners(0);
export interface LiveEvent { type: 'cart' | 'order' | 'group'; data: unknown }

export const publish = (topic: string, event: LiveEvent): void => { emitter.emit(topic, event); };
export function subscribe(topic: string, fn: (e: LiveEvent) => void): () => void {
  emitter.on(topic, fn);
  return () => emitter.off(topic, fn);
}
