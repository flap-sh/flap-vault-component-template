export declare const HOST_ACTION_ID_PATTERN: string;
export declare const MAX_HOST_ACTIONS: 32;
export function isHostActionId(value: unknown): value is `${string}.${string}`;
export function isHostActionList(value: unknown): value is `${string}.${string}`[];
