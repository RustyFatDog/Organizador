import { EventEmitter } from 'node:events';

/**
 * Avisos internos:
 *  - 'change' (área): algo cambió; los navegadores abiertos recargan esa parte.
 *  - 'task-saved' (id) / 'task-deleted' ({id, link}): para enviar la tarea a Google/iCloud.
 *  - 'expense-added' (transacción): para comprobar el presupuesto.
 */
export const bus = new EventEmitter();
bus.setMaxListeners(100);
